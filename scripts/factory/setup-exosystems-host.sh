#!/usr/bin/env bash
set -euo pipefail

# Idempotent provisioner for hosting the Excalidraw-rs Software Factory backend on a 2 GB RAM Linux VPS (exosystems.net).
# Preserves existing :80/:443 web services, creates zram + swapfile safety net, installs express-only Gateway deps,
# configures cgroup-capped systemd units, and emits/applies SSE-safe reverse-proxy configs.

if [ "$(id -u)" -ne 0 ]; then
  echo "Run setup-exosystems-host.sh as root (e.g. sudo bash setup-exosystems-host.sh)." >&2
  exit 1
fi

FACTORY_DOMAIN="${FACTORY_DOMAIN:-factory.exosystems.net}"
BASE_PREFIX="${FACTORY_BASE_PREFIX:-}"
BASE_DIR="${EXCALIDRAW_FACTORY_ROOT:-/opt/excalidraw-factory}"
APP_DIR="$BASE_DIR/app"
RUNTIME_DIR="$BASE_DIR/runtime"
CACHE_DIR="$BASE_DIR/cache"
HOME_DIR="$BASE_DIR/home"
GATEWAY_DEPS_DIR="$BASE_DIR/gateway-deps"
PROXY_DIR="$BASE_DIR/proxy"
ENV_DIR="/etc/excalidraw-factory"
ENV_FILE="$ENV_DIR/env"
REPO_URL="${EXCALIDRAW_RS_REPO_URL:-https://github.com/adamosophy/Excalidraw-rs.git}"
GATEWAY_PORT="${FACTORY_GATEWAY_PORT:-3080}"
ARCHON_PORT="${ARCHON_WEB_PORT:-3090}"
SWAPFILE_SIZE_GB="${FACTORY_SWAPFILE_GB:-3}"

for arg in "$@"; do
  case "$arg" in
    --domain=*) FACTORY_DOMAIN="${arg#*=}" ;;
    --prefix=*) BASE_PREFIX="${arg#*=}" ;;
  esac
done

echo "[1/7] Ensuring compressed zram + swapfile safety net for 2 GB host..."
modprobe zram >/dev/null 2>&1 || true

cat > /etc/systemd/system/excalidraw-factory-zram.service <<'UNIT'
[Unit]
Description=Configure 1 GB zstd zram swap for Excalidraw-rs Factory
After=local-fs.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/bash -c 'set -e; modprobe zram || true; [ -b /dev/zram0 ] || exit 0; swapoff /dev/zram0 >/dev/null 2>&1 || true; echo 1 > /sys/block/zram0/reset 2>/dev/null || true; echo zstd > /sys/block/zram0/comp_algorithm 2>/dev/null || true; echo 1073741824 > /sys/block/zram0/disksize; mkswap -q /dev/zram0; swapon -p 100 /dev/zram0'
ExecStop=/bin/bash -c 'swapoff /dev/zram0 >/dev/null 2>&1 || true'

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable excalidraw-factory-zram.service >/dev/null 2>&1 || true
systemctl restart excalidraw-factory-zram.service >/dev/null 2>&1 || true

if ! swapon --show=NAME --noheadings 2>/dev/null | grep -q '^/swapfile$'; then
  if [ ! -f /swapfile ]; then
    fallocate -l "${SWAPFILE_SIZE_GB}G" /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count="$((SWAPFILE_SIZE_GB * 1024))" status=progress
    chmod 0600 /swapfile
    mkswap -q /swapfile
  else
    chmod 0600 /swapfile
  fi
  swapon -p 10 /swapfile || true
fi

if ! grep -q '^/swapfile ' /etc/fstab 2>/dev/null; then
  printf '/swapfile none swap sw,pri=10 0 0\n' >> /etc/fstab
fi

cat > /etc/sysctl.d/99-excalidraw-factory.conf <<'SYSCTL'
vm.swappiness=100
vm.page-cluster=0
vm.vfs_cache_pressure=75
SYSCTL
sysctl --system >/dev/null 2>&1 || true

echo "[2/7] Installing minimal OS packages & Bun runtime..."
export DEBIAN_FRONTEND=noninteractive
if command -v apt-get >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq curl git python3 python3-venv sqlite3 ca-certificates unzip xz-utils >/dev/null
fi

if [ ! -x /usr/local/bin/bun ]; then
  if command -v bun >/dev/null 2>&1; then
    ln -sf "$(command -v bun)" /usr/local/bin/bun
  else
    curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash >/dev/null 2>&1 || true
  fi
fi

if [ ! -x /usr/local/bin/bun ]; then
  echo "Failed to install bun to /usr/local/bin/bun" >&2
  exit 1
fi

echo "[3/7] Preparing isolated directories under $BASE_DIR..."
mkdir -p \
  "$APP_DIR" \
  "$RUNTIME_DIR/bin" \
  "$RUNTIME_DIR/archon-home" \
  "$RUNTIME_DIR/opencode-config" \
  "$RUNTIME_DIR/private" \
  "$CACHE_DIR/bin" \
  "$CACHE_DIR/archon" \
  "$CACHE_DIR/ladybug-memory" \
  "$CACHE_DIR/decision-model/julia-1-onnx" \
  "$HOME_DIR/.cache/codebase-memory-mcp" \
  "$GATEWAY_DEPS_DIR" \
  "$PROXY_DIR" \
  "$ENV_DIR"
chmod 700 "$RUNTIME_DIR/private" "$ENV_DIR"

# Preserve existing secrets/token in /etc/excalidraw-factory/env; generate token only if missing.
EXISTING_TOKEN=""
if [ -f "$ENV_FILE" ]; then
  # shellcheck disable=SC1090
  set +u
  set -a
  . "$ENV_FILE"
  set +a
  set -u
  EXISTING_TOKEN="${FACTORY_REMOTE_TOKEN:-}"
fi

if [ -z "$EXISTING_TOKEN" ]; then
  EXISTING_TOKEN=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
fi

python3 - "$ENV_FILE" "$EXISTING_TOKEN" "$BASE_DIR" "$RUNTIME_DIR" "$CACHE_DIR" "$HOME_DIR" "$APP_DIR" "$GATEWAY_PORT" "$ARCHON_PORT" "$BASE_PREFIX" <<'PY'
import os, pathlib, shlex, sys

env_path = pathlib.Path(sys.argv[1])
token, base_dir, runtime_dir, cache_dir, home_dir, app_dir, gw_port, archon_port, base_prefix = sys.argv[2:11]

preserved = {}
for k in ("GITHUB_PAT", "OPENCODE_API_KEY", "GEMINI_API_KEY", "FACTORY_GIT_NAME", "FACTORY_GIT_EMAIL"):
    v = os.environ.get(k, "").strip()
    if v:
        preserved[k] = v

lines = [
    f"FACTORY_GATEWAY_MODE=1",
    f"FACTORY_SYSTEMD_MANAGED=1",
    f"FACTORY_LOW_RAM=1",
    f"FACTORY_GATEWAY_HOST=127.0.0.1",
    f"FACTORY_GATEWAY_PORT={gw_port}",
    f"ARCHON_WEB_PORT={archon_port}",
    f"FACTORY_REMOTE_TOKEN={shlex.quote(token)}",
    f"FACTORY_HOME={shlex.quote(home_dir)}",
    f"HOME={shlex.quote(home_dir)}",
    f"XDG_CACHE_HOME={shlex.quote(home_dir + '/.cache')}",
    f"FACTORY_RUNTIME_DIR={shlex.quote(runtime_dir)}",
    f"FACTORY_CACHE_DIR={shlex.quote(cache_dir)}",
    f"APPLET_ROOT={shlex.quote(app_dir)}",
    f"EXCALIDRAW_RS_ROOT={shlex.quote(runtime_dir + '/Excalidraw-rs')}",
    f"FACTORY_SEED_DIR={shlex.quote(app_dir + '/scripts/factory')}",
    f"FACTORY_REMOTE_ENV_FILE={shlex.quote(str(env_path))}",
    f"FACTORY_UPGRADED_FLAG={shlex.quote(runtime_dir + '/factory-upgraded.flag')}",
    f"LADYBUG_PID_FILE={shlex.quote(runtime_dir + '/ladybug-mcp.pid')}",
    f"LADYBUG_WATCH_INTERVAL_SEC=15",
    f"DECISION_PID_FILE={shlex.quote(runtime_dir + '/decision-mcp.pid')}",
    f"DECISION_LAZY_LOAD=1",
    f"DECISION_IDLE_UNLOAD_SEC=300",
    f"PATH=/usr/local/bin:/usr/bin:/bin",
]
if base_prefix:
    lines.append(f"FACTORY_BASE_PREFIX={shlex.quote(base_prefix)}")

for k, v in sorted(preserved.items()):
    lines.append(f"{k}={shlex.quote(v)}")
if "GITHUB_PAT" in preserved:
    lines.append(f"GITHUB_TOKEN={shlex.quote(preserved['GITHUB_PAT'])}")
    lines.append(f"GH_TOKEN={shlex.quote(preserved['GITHUB_PAT'])}")

env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
os.chmod(env_path, 0o600)
PY

echo "[4/7] Syncing Excalidraw-rs gateway workspace & installing express only..."
if [ ! -d "$APP_DIR/.git" ]; then
  rm -rf "$APP_DIR"
  git clone --depth 25 "$REPO_URL" "$APP_DIR"
else
  git -C "$APP_DIR" fetch --depth 25 origin main || true
  if [ -z "$(git -C "$APP_DIR" status --porcelain --untracked-files=no 2>/dev/null || true)" ]; then
    git -C "$APP_DIR" pull --ff-only origin main || true
  fi
fi

# Install ONLY express runtime in gateway-deps (zero Vite/React/Tailwind dev deps on 2 GB host)
if [ ! -d "$GATEWAY_DEPS_DIR/node_modules/express" ]; then
  printf '{"name":"excalidraw-factory-gateway-deps","private":true}\n' > "$GATEWAY_DEPS_DIR/package.json"
  (cd "$GATEWAY_DEPS_DIR" && /usr/local/bin/bun add express --production >/dev/null)
fi
ln -sfn "$GATEWAY_DEPS_DIR/node_modules" "$APP_DIR/node_modules"

echo "[5/7] Hydrating Factory binaries, repos & models in --low-ram sequential mode..."
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
chmod +x "$APP_DIR/scripts/factory/rehydrate.sh"
bash "$APP_DIR/scripts/factory/rehydrate.sh" --low-ram

echo "[6/7] Installing memory-capped systemd services..."
cat > /etc/systemd/system/excalidraw-factory-cbm.service <<UNIT
[Unit]
Description=Codebase Memory MCP Keepalive Daemon (Excalidraw-rs)
After=network-online.target

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
WorkingDirectory=$RUNTIME_DIR
ExecStart=/bin/bash -c 'exec tail -f /dev/null | /usr/local/bin/codebase-memory-mcp'
Restart=always
RestartSec=4
MemoryHigh=160M
MemoryMax=280M

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/excalidraw-factory-ladybug.service <<UNIT
[Unit]
Description=LadybugDB Operational Memory MCP Server (127.0.0.1:3177)
After=network-online.target excalidraw-factory-cbm.service

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
WorkingDirectory=$RUNTIME_DIR
ExecStart=$CACHE_DIR/ladybug-venv/bin/python $RUNTIME_DIR/bin/ladybug_memory_mcp.py --transport sse --host 127.0.0.1 --port 3177
Restart=always
RestartSec=4
MemoryHigh=160M
MemoryMax=260M

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/excalidraw-factory-decision.service <<UNIT
[Unit]
Description=Julia-1-ONNX Lazy Decision MCP Server (127.0.0.1:3178)
After=network-online.target

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
WorkingDirectory=$RUNTIME_DIR
ExecStart=$CACHE_DIR/decision-venv/bin/python $RUNTIME_DIR/bin/decision_mcp.py --transport sse --host 127.0.0.1 --port 3178
Restart=always
RestartSec=5
MemoryHigh=520M
MemoryMax=760M

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/excalidraw-factory-archon.service <<UNIT
[Unit]
Description=Archon Console Backend & Web Server (127.0.0.1:$ARCHON_PORT)
After=network-online.target excalidraw-factory-ladybug.service

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
Environment=PORT=$ARCHON_PORT
Environment=ARCHON_HOME=$RUNTIME_DIR/archon-home
WorkingDirectory=$RUNTIME_DIR/Excalidraw-rs
ExecStart=/bin/bash -c 'ARCHON_CUR=\$(readlink -f "$CACHE_DIR/archon/current" 2>/dev/null || true); [ -f "\$ARCHON_CUR/packages/cli/src/cli.ts" ] || ARCHON_CUR=\$(find "$CACHE_DIR/archon" -maxdepth 4 -path "*/packages/cli/src/cli.ts" | head -n 1 | xargs -r dirname | xargs -r dirname | xargs -r dirname); exec /usr/local/bin/bun "\$ARCHON_CUR/packages/cli/src/cli.ts" serve --port $ARCHON_PORT'
Restart=always
RestartSec=5
MemoryHigh=260M
MemoryMax=420M

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/excalidraw-factory-gateway.service <<UNIT
[Unit]
Description=Excalidraw-rs Factory Authenticated Gateway (127.0.0.1:$GATEWAY_PORT)
After=network-online.target excalidraw-factory-ladybug.service excalidraw-factory-decision.service excalidraw-factory-archon.service

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
WorkingDirectory=$APP_DIR
ExecStart=/usr/local/bin/bun $APP_DIR/server.ts
Restart=always
RestartSec=4
MemoryHigh=160M
MemoryMax=260M

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable \
  excalidraw-factory-cbm.service \
  excalidraw-factory-ladybug.service \
  excalidraw-factory-decision.service \
  excalidraw-factory-archon.service \
  excalidraw-factory-gateway.service >/dev/null
systemctl restart \
  excalidraw-factory-cbm.service \
  excalidraw-factory-ladybug.service \
  excalidraw-factory-decision.service \
  excalidraw-factory-archon.service \
  excalidraw-factory-gateway.service

echo "[7/7] Generating SSE-safe reverse proxy templates..."
cat > "$PROXY_DIR/nginx-factory.conf" <<NGINX
# Subdomain HTTPS reverse proxy for Excalidraw-rs Remote Factory Gateway.
# Place inside /etc/nginx/sites-available/ and symlink to sites-enabled/ (provision TLS with certbot --nginx -d $FACTORY_DOMAIN).
server {
    listen 80;
    server_name $FACTORY_DOMAIN;

    # Reject internal probes
    location ^~ /internal/ {
        return 403;
    }

    location / {
        proxy_pass http://127.0.0.1:$GATEWAY_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Authorization \$http_authorization;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "";

        # Mandatory for unbuffered /api/events and Archon SSE streams
        proxy_buffering off;
        proxy_cache off;
        proxy_request_buffering off;
        chunked_transfer_encoding on;
        add_header X-Accel-Buffering no;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
NGINX

cat > "$PROXY_DIR/Caddyfile.factory" <<CADDY
$FACTORY_DOMAIN {
    @internal path /internal/*
    respond @internal 403

    reverse_proxy 127.0.0.1:$GATEWAY_PORT {
        flush_interval -1
        transport http {
            read_timeout 3600s
        }
    }
}
CADDY

# Non-destructive nginx subdomain drop-in ONLY if nginx is present and server_name isn't already configured (with automatic rollback)
NGINX_SITE="/etc/nginx/sites-available/${FACTORY_DOMAIN}.conf"
NGINX_LINK="/etc/nginx/sites-enabled/${FACTORY_DOMAIN}.conf"
if command -v nginx >/dev/null 2>&1 && [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
  if ! grep -Rqs "server_name.*${FACTORY_DOMAIN}" /etc/nginx/sites-enabled 2>/dev/null; then
    cp -f "$PROXY_DIR/nginx-factory.conf" "$NGINX_SITE"
    ln -sfn "$NGINX_SITE" "$NGINX_LINK"
    if nginx -t >/dev/null 2>&1; then
      systemctl reload nginx >/dev/null 2>&1 || true
      echo "Nginx drop-in enabled cleanly at $NGINX_LINK"
    else
      rm -f "$NGINX_LINK" "$NGINX_SITE"
      echo "Nginx test failed; rolled back drop-in so existing exosystems.net services remain untouched." >&2
    fi
  fi
fi

echo ""
echo "=================================================================="
echo "Excalidraw-rs Factory Remote Gateway setup complete."
echo "Local Gateway health check:"
curl -fsS "http://127.0.0.1:${GATEWAY_PORT}/api/gateway/health" || echo "(gateway still warming)"
echo ""
echo "Environment file (chmod 0600): $ENV_FILE"
echo "Nginx template: $PROXY_DIR/nginx-factory.conf"
echo "Caddy template: $PROXY_DIR/Caddyfile.factory"
echo "Set these two AI Studio Secrets:"
echo "  FACTORY_REMOTE_URL=https://${FACTORY_DOMAIN}${BASE_PREFIX}"
echo "  FACTORY_REMOTE_TOKEN=<value stored in FACTORY_REMOTE_TOKEN inside $ENV_FILE>"
echo "=================================================================="
