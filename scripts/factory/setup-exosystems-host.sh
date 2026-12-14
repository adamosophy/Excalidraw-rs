#!/usr/bin/env bash
set -euo pipefail

# Idempotent provisioner for hosting the ExoFactory backend on a 2 GB RAM Linux VPS (exosystems.net).
# Preserves existing :80/:443 web services, creates zram + swapfile safety net, installs express-only Gateway deps,
# configures cgroup-capped systemd units, and emits/applies SSE-safe reverse-proxy configs.

if [ "$(id -u)" -ne 0 ]; then
  echo "Run setup-exosystems-host.sh as root (e.g. sudo bash setup-exosystems-host.sh)." >&2
  exit 1
fi

FACTORY_DOMAIN="${FACTORY_DOMAIN:-exofactory.exosystems.net}"
BASE_PREFIX="${FACTORY_BASE_PREFIX:-}"
BASE_DIR="${EXOFACTORY_ROOT:-/opt/exofactory}"
APP_DIR="$BASE_DIR/app"
RUNTIME_DIR="$BASE_DIR/runtime"
CACHE_DIR="$BASE_DIR/cache"
HOME_DIR="$BASE_DIR/home"
GATEWAY_DEPS_DIR="$BASE_DIR/gateway-deps"
PROXY_DIR="$BASE_DIR/proxy"
ENV_DIR="/etc/exofactory"
ENV_FILE="$ENV_DIR/env"
REPO_URL="${EXCALIDRAW_RS_REPO_URL:-https://github.com/adamosophy/Excalidraw-rs.git}"
UI_DIST_URL="${EXOFACTORY_DIST_URL:-https://github.com/adamosophy/Excalidraw-rs/releases/download/exofactory-dist/exofactory-dist.tar.gz}"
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

cat > /etc/systemd/system/exofactory-zram.service <<'UNIT'
[Unit]
Description=Configure 1 GB zstd zram swap for ExoFactory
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
systemctl enable exofactory-zram.service >/dev/null 2>&1 || true
systemctl restart exofactory-zram.service >/dev/null 2>&1 || true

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

cat > /etc/sysctl.d/99-exofactory.conf <<'SYSCTL'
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

# Preserve existing secrets/tokens in /etc/exofactory/env; generate missing tokens cleanly.
EXISTING_TOKEN=""
EXISTING_WEBHOOK_SECRET=""
if [ -f "$ENV_FILE" ]; then
  # shellcheck disable=SC1090
  set +u
  set -a
  . "$ENV_FILE"
  set +a
  set -u
  EXISTING_TOKEN="${FACTORY_REMOTE_TOKEN:-}"
  EXISTING_WEBHOOK_SECRET="${GITHUB_WEBHOOK_SECRET:-}"
fi

if [ -z "$EXISTING_TOKEN" ]; then
  EXISTING_TOKEN=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
fi
if [ -z "$EXISTING_WEBHOOK_SECRET" ]; then
  EXISTING_WEBHOOK_SECRET=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
fi

python3 - "$ENV_FILE" "$EXISTING_TOKEN" "$EXISTING_WEBHOOK_SECRET" "$BASE_DIR" "$RUNTIME_DIR" "$CACHE_DIR" "$HOME_DIR" "$APP_DIR" "$GATEWAY_PORT" "$ARCHON_PORT" "$BASE_PREFIX" "$FACTORY_DOMAIN" "$UI_DIST_URL" <<'PY'
import os, pathlib, shlex, sys

env_path = pathlib.Path(sys.argv[1])
token, webhook_secret, base_dir, runtime_dir, cache_dir, home_dir, app_dir, gw_port, archon_port, base_prefix, factory_domain, ui_dist_url = sys.argv[2:14]

PRESERVE_KEYS = (
    "GITHUB_PAT",
    "OPENCODE_API_KEY",
    "GEMINI_API_KEY",
    "FACTORY_GIT_NAME",
    "FACTORY_GIT_EMAIL",
    "APP_URL",
    "FACTORY_REMOTE_URL",
    "EXOFACTORY_DIST_URL",
    "GITHUB_CLIENT_ID",
    "GITHUB_CLIENT_SECRET",
    "GITHUB_APP_CLIENT_ID",
    "GITHUB_APP_CLIENT_SECRET",
    "GITHUB_APP_SLUG",
    "GITHUB_APP_ID",
    "GITHUB_APP_PRIVATE_KEY",
    "GITHUB_APP_PRIVATE_KEY_PATH",
    "GITHUB_WEBHOOK_SECRET",
    "GITHUB_APP_WEBHOOK_SECRET",
    "FACTORY_OWNER_LOGINS",
    "DBOS_DATABASE_URL",
    "NEON_API_KEY",
    "NEON_PROJECT_ID",
    "NEON_BRANCH_NAME",
    "NEON_DATABASE_NAME",
    "NEON_ROLE_NAME",
)

preserved = {}
if env_path.exists():
    for raw_line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        if k in PRESERVE_KEYS:
            parsed = shlex.split(v)
            val = parsed[0] if parsed else ""
            if val:
                preserved[k] = val

for k in PRESERVE_KEYS:
    v = os.environ.get(k, "").strip()
    if v:
        preserved[k] = v

if not preserved.get("APP_URL"):
    preserved["APP_URL"] = f"https://{factory_domain}{base_prefix}"
if not preserved.get("EXOFACTORY_DIST_URL"):
    preserved["EXOFACTORY_DIST_URL"] = ui_dist_url

lines = [
    f"FACTORY_GATEWAY_MODE=1",
    f"FACTORY_SYSTEMD_MANAGED=1",
    f"FACTORY_LOW_RAM=1",
    f"FACTORY_GATEWAY_HOST=127.0.0.1",
    f"FACTORY_GATEWAY_PORT={gw_port}",
    f"ARCHON_WEB_PORT={archon_port}",
    f"FACTORY_REMOTE_TOKEN={shlex.quote(token)}",
    f"GITHUB_WEBHOOK_SECRET={shlex.quote(webhook_secret)}",
    f"FACTORY_HOME={shlex.quote(home_dir)}",
    f"HOME={shlex.quote(home_dir)}",
    f"XDG_CONFIG_HOME={shlex.quote(home_dir + '/.config')}",
    f"XDG_CACHE_HOME={shlex.quote(home_dir + '/.cache')}",
    f"OPENCODE_CONFIG_DIR={shlex.quote(runtime_dir + '/opencode-config')}",
    f"OPENCODE_CONFIG={shlex.quote(runtime_dir + '/opencode-config/opencode.jsonc')}",
    f"FACTORY_RUNTIME_DIR={shlex.quote(runtime_dir)}",
    f"FACTORY_CACHE_DIR={shlex.quote(cache_dir)}",
    f"APPLET_ROOT={shlex.quote(app_dir)}",
    f"EXCALIDRAW_RS_ROOT={shlex.quote(runtime_dir + '/Excalidraw-rs')}",
    f"FACTORY_SEED_DIR={shlex.quote(app_dir + '/scripts/factory')}",
    f"FACTORY_REMOTE_ENV_FILE={shlex.quote(str(env_path))}",
    f"FACTORY_UPGRADED_FLAG={shlex.quote(runtime_dir + '/factory-upgraded.flag')}",
    f"LADYBUG_PID_FILE={shlex.quote(runtime_dir + '/ladybug-mcp.pid')}",
    f"LADYBUG_WATCH_INTERVAL_SEC=15",
    f"LADYBUG_IDLE_UNLOAD_SEC=900",
    f"LADYBUG_MAX_OPEN_DBS=3",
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

echo "[4/7] Syncing ExoFactory gateway workspace & installing express only..."
if [ ! -d "$APP_DIR/.git" ]; then
  rm -rf "$APP_DIR"
  git clone --depth 25 "$REPO_URL" "$APP_DIR"
else
  git -C "$APP_DIR" config core.fileMode false
  git -C "$APP_DIR" fetch --depth 25 origin main
  git -C "$APP_DIR" reset --hard origin/main
fi

# Install ONLY express runtime in gateway-deps (unpinned latest, zero Vite/React/Tailwind dev deps on 2 GB host)
if [ ! -d "$GATEWAY_DEPS_DIR/node_modules/express" ] || ! grep -qE '"express":\s*"\^?5\.' "$GATEWAY_DEPS_DIR/package.json" 2>/dev/null; then
  printf '{"name":"exofactory-gateway-deps","private":true}\n' > "$GATEWAY_DEPS_DIR/package.json"
  (cd "$GATEWAY_DEPS_DIR" && /usr/local/bin/bun add express@latest --production >/dev/null)
fi
ln -sfn "$GATEWAY_DEPS_DIR/node_modules" "$APP_DIR/node_modules"

sync_ui_dist() {
  local target_sha
  target_sha="$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || echo "")"
  local fallback_url="${EXOFACTORY_DIST_URL:-$UI_DIST_URL}"
  local tmp_tar="/tmp/exofactory-dist.$$.tar.gz"
  local resolved_line
  resolved_line="$(python3 - "$REPO_URL" "$target_sha" "$fallback_url" <<'PY'
import json, os, re, sys, urllib.request

repo_url, target_sha, fallback_url = sys.argv[1:4]
m = re.search(r'github\.com[:/]([^/]+/[^/.]+?)(?:\.git)?$', repo_url.strip())
repo_slug = m.group(1) if m else "adamosophy/Excalidraw-rs"
stamped_name = f"exofactory-dist-{target_sha}.tar.gz" if target_sha else ""
chosen_url = ""
expected_digest = ""

headers = {"Accept": "application/vnd.github+json", "User-Agent": "ExoFactory"}
gh_tok = os.environ.get("GITHUB_PAT") or os.environ.get("GITHUB_TOKEN") or ""
if gh_tok:
    headers["Authorization"] = f"Bearer {gh_tok}"

try:
    req = urllib.request.Request(f"https://api.github.com/repos/{repo_slug}/releases/tags/exofactory-dist", headers=headers)
    with urllib.request.urlopen(req, timeout=15) as r:
        rel = json.loads(r.read().decode("utf-8"))
    assets = rel.get("assets") or []
    match = next((a for a in assets if stamped_name and a.get("name") == stamped_name), None)
    if not match:
        match = next((a for a in assets if a.get("name") == "exofactory-dist.tar.gz"), None)
    if match:
        chosen_url = str(match.get("browser_download_url") or "")
        expected_digest = str(match.get("digest") or "")
except Exception:
    pass

if not chosen_url:
    chosen_url = fallback_url

print(f"{chosen_url}\t{expected_digest}")
PY
)"
  local dist_url expected_digest
  dist_url="$(printf '%s' "$resolved_line" | cut -f1)"
  expected_digest="$(printf '%s' "$resolved_line" | cut -f2)"
  if curl -fsSL --retry 2 --max-time 60 "$dist_url" -o "$tmp_tar"; then
    if [ -n "$expected_digest" ]; then
      local actual_digest
      actual_digest="sha256:$(sha256sum "$tmp_tar" | awk '{print $1}')"
      if [ "$actual_digest" != "$expected_digest" ]; then
        rm -f "$tmp_tar"
        echo "Warning: Web UI bundle checksum mismatch (got $actual_digest, expected $expected_digest); keeping existing dist." >&2
        return 1
      fi
    fi
    rm -rf "$APP_DIR/dist.next" "$APP_DIR/dist.prev"
    mkdir -p "$APP_DIR/dist.next"
    if tar -xzf "$tmp_tar" -C "$APP_DIR/dist.next" && [ -f "$APP_DIR/dist.next/index.html" ]; then
      if [ -d "$APP_DIR/dist" ]; then
        mv "$APP_DIR/dist" "$APP_DIR/dist.prev"
      fi
      mv "$APP_DIR/dist.next" "$APP_DIR/dist"
      rm -rf "$APP_DIR/dist.prev"
      echo "Synced verified Web UI bundle into $APP_DIR/dist"
    else
      rm -rf "$APP_DIR/dist.next"
      echo "Warning: Downloaded Web UI archive did not contain index.html; keeping existing dist." >&2
    fi
    rm -f "$tmp_tar"
  else
    rm -f "$tmp_tar"
    echo "Warning: Web UI bundle not yet available at $dist_url (will sync on next deploy)." >&2
  fi
}
sync_ui_dist || true

echo "[5/7] Hydrating ExoFactory binaries, repos & models in --low-ram sequential mode..."
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
bash "$APP_DIR/scripts/factory/rehydrate.sh" --low-ram

echo "[6/7] Installing memory-capped ExoFactory systemd services..."
cat > /etc/systemd/system/exofactory-cbm.service <<UNIT
[Unit]
Description=ExoFactory Codebase Memory MCP Keepalive Daemon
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

cat > /etc/systemd/system/exofactory-ladybug.service <<UNIT
[Unit]
Description=ExoFactory LadybugDB Operational Memory MCP Server (127.0.0.1:3177)
After=network-online.target exofactory-cbm.service

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
WorkingDirectory=$RUNTIME_DIR
ExecStart=$CACHE_DIR/ladybug-venv/bin/python $RUNTIME_DIR/bin/ladybug_memory_mcp.py --transport sse --host 127.0.0.1 --port 3177
Restart=always
RestartSec=4
MemoryHigh=200M
MemoryMax=320M

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/exofactory-decision.service <<UNIT
[Unit]
Description=ExoFactory Julia-1-ONNX Lazy Decision MCP Server (127.0.0.1:3178)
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

cat > /etc/systemd/system/exofactory-archon.service <<UNIT
[Unit]
Description=ExoFactory Archon Backend & Web Server (127.0.0.1:$ARCHON_PORT)
After=network-online.target exofactory-ladybug.service

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
UnsetEnvironment=GITHUB_APP_ID GITHUB_APP_PRIVATE_KEY GITHUB_APP_PRIVATE_KEY_PATH GITHUB_APP_CLIENT_ID GITHUB_APP_CLIENT_SECRET GITHUB_APP_WEBHOOK_SECRET GITHUB_APP_SLUG GITHUB_APP_INSTALLATION_ID
Environment=PORT=$ARCHON_PORT
Environment=ARCHON_HOME=$RUNTIME_DIR/archon-home
WorkingDirectory=$RUNTIME_DIR/Excalidraw-rs
ExecStart=/bin/bash -c 'ARCHON_CUR=\$(readlink -f "$CACHE_DIR/archon/current" 2>/dev/null || true); [ -f "\$ARCHON_CUR/packages/cli/src/cli.ts" ] || ARCHON_CUR=\$(find "$CACHE_DIR/archon" -maxdepth 4 -path "*/packages/cli/src/cli.ts" | head -n 1 | xargs -r dirname | xargs -r dirname | xargs -r dirname); exec /usr/local/bin/bun "\$ARCHON_CUR/packages/cli/src/cli.ts" serve --port $ARCHON_PORT'
Restart=always
RestartSec=5
# No OS cgroup memory cap on exofactory-archon.service so crash causes remain directly observable.

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/exofactory-gateway.service <<UNIT
[Unit]
Description=ExoFactory Authenticated Gateway (127.0.0.1:$GATEWAY_PORT)
After=network-online.target exofactory-ladybug.service exofactory-decision.service exofactory-archon.service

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
  exofactory-cbm.service \
  exofactory-ladybug.service \
  exofactory-decision.service \
  exofactory-archon.service \
  exofactory-gateway.service >/dev/null

cat > /usr/local/sbin/exofactory-update.sh <<UPDATER
#!/usr/bin/env bash
set -euo pipefail

exec 200>/run/exofactory-update.lock
flock -x 200

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

APP_DIR="$APP_DIR"
RUNTIME_DIR="$RUNTIME_DIR"
BASE_DIR="$BASE_DIR"

UPDATE_PASS=0
while :; do
  UPDATE_PASS=\$((UPDATE_PASS + 1))
  rm -f /run/exofactory-update.pending

  PREV_SHA=\$(git -C "\$APP_DIR" rev-parse HEAD 2>/dev/null || echo "")
  git -C "\$APP_DIR" config core.fileMode false
  git -C "\$APP_DIR" fetch --depth 25 origin main
  git -C "\$APP_DIR" reset --hard origin/main
  NEW_SHA=\$(git -C "\$APP_DIR" rev-parse HEAD 2>/dev/null || echo "")

  if [ -d "\$RUNTIME_DIR/Excalidraw-rs/.git" ]; then
    git -C "\$RUNTIME_DIR/Excalidraw-rs" config core.fileMode false >/dev/null 2>&1 || true
    git -C "\$RUNTIME_DIR/Excalidraw-rs" fetch --depth 25 origin main >/dev/null 2>&1 || true
    git -C "\$RUNTIME_DIR/Excalidraw-rs" checkout -- . >/dev/null 2>&1 || true
    git -C "\$RUNTIME_DIR/Excalidraw-rs" reset --hard origin/main >/dev/null 2>&1 || true
  fi

  mkdir -p "\$RUNTIME_DIR/bin" "\$RUNTIME_DIR/opencode-config"
  cp -f "\$APP_DIR/scripts/factory/ladybug_memory_mcp.py" "\$RUNTIME_DIR/bin/"
  cp -f "\$APP_DIR/scripts/factory/session_dbos.py" "\$RUNTIME_DIR/bin/"
  cp -f "\$APP_DIR/scripts/factory/decision_mcp.py" "\$RUNTIME_DIR/bin/"
  cp -f "\$APP_DIR/scripts/factory/sync_ladybug_memory.py" "\$RUNTIME_DIR/bin/"
  cp -f "\$APP_DIR/scripts/factory/record_tool_inventory.py" "\$RUNTIME_DIR/bin/"
  cp -f "\$APP_DIR/scripts/factory/archon-config.yaml" "\$RUNTIME_DIR/archon-home/config.yaml" 2>/dev/null || true
  ARCHON_CUR_FOR_PLUGIN=\$(readlink -f "\$BASE_DIR/cache/archon/current" 2>/dev/null || true)
  if [ -n "\$ARCHON_CUR_FOR_PLUGIN" ] && [ -f "\$APP_DIR/scripts/factory/archon-opencode-plugin/install-plugin.ts" ] && [ -x /usr/local/bin/bun ]; then
    /usr/local/bin/bun --no-env-file "\$APP_DIR/scripts/factory/archon-opencode-plugin/install-plugin.ts" "\$RUNTIME_DIR/archon-home/plugins" "\$ARCHON_CUR_FOR_PLUGIN" >>"\$BASE_DIR/cache/archon-install.log" 2>&1 || true
  fi

  if [ ! -d "\$BASE_DIR/gateway-deps/node_modules/express" ] || ! grep -qE '"express":\s*"\^?5\.' "\$BASE_DIR/gateway-deps/package.json" 2>/dev/null; then
    printf '{"name":"exofactory-gateway-deps","private":true}\n' > "\$BASE_DIR/gateway-deps/package.json"
    (cd "\$BASE_DIR/gateway-deps" && /usr/local/bin/bun add express@latest --production >/dev/null)
  fi
  ln -sfn "\$BASE_DIR/gateway-deps/node_modules" "\$APP_DIR/node_modules"

  FALLBACK_DIST_URL="\${EXOFACTORY_DIST_URL:-$UI_DIST_URL}"
  REPO_URL_VAL="\${EXCALIDRAW_RS_REPO_URL:-$REPO_URL}"
  RESOLVED_LINE=\$(python3 - "\$REPO_URL_VAL" "\$NEW_SHA" "\$FALLBACK_DIST_URL" <<'PY'
import json, os, re, sys, urllib.request

repo_url, target_sha, fallback_url = sys.argv[1:4]
m = re.search(r'github\.com[:/]([^/]+/[^/.]+?)(?:\.git)?$', repo_url.strip())
repo_slug = m.group(1) if m else "adamosophy/Excalidraw-rs"
stamped_name = f"exofactory-dist-{target_sha}.tar.gz" if target_sha else ""
chosen_url = ""
expected_digest = ""

headers = {"Accept": "application/vnd.github+json", "User-Agent": "ExoFactory"}
gh_tok = os.environ.get("GITHUB_PAT") or os.environ.get("GITHUB_TOKEN") or ""
if gh_tok:
    headers["Authorization"] = f"Bearer {gh_tok}"

try:
    req = urllib.request.Request(f"https://api.github.com/repos/{repo_slug}/releases/tags/exofactory-dist", headers=headers)
    with urllib.request.urlopen(req, timeout=15) as r:
        rel = json.loads(r.read().decode("utf-8"))
    assets = rel.get("assets") or []
    match = next((a for a in assets if stamped_name and a.get("name") == stamped_name), None)
    if not match:
        match = next((a for a in assets if a.get("name") == "exofactory-dist.tar.gz"), None)
    if match:
        chosen_url = str(match.get("browser_download_url") or "")
        expected_digest = str(match.get("digest") or "")
except Exception:
    pass

if not chosen_url:
    chosen_url = fallback_url

print(f"{chosen_url}\t{expected_digest}")
PY
)
  DIST_URL="\$(printf '%s' "\$RESOLVED_LINE" | cut -f1)"
  EXPECTED_DIGEST="\$(printf '%s' "\$RESOLVED_LINE" | cut -f2)"
  TMP_TAR="/tmp/exofactory-dist.\$\$.tar.gz"
  if curl -fsSL --retry 2 --max-time 60 "\$DIST_URL" -o "\$TMP_TAR"; then
    if [ -n "\$EXPECTED_DIGEST" ]; then
      ACTUAL_DIGEST="sha256:\$(sha256sum "\$TMP_TAR" | awk '{print \$1}')"
      if [ "\$ACTUAL_DIGEST" != "\$EXPECTED_DIGEST" ]; then
        rm -f "\$TMP_TAR"
        echo "ERROR: Web UI bundle checksum mismatch for \$DIST_URL (got \$ACTUAL_DIGEST, expected \$EXPECTED_DIGEST)" >&2
        exit 1
      fi
    fi
    rm -rf "\$APP_DIR/dist.next" "\$APP_DIR/dist.prev"
    mkdir -p "\$APP_DIR/dist.next"
    if tar -xzf "\$TMP_TAR" -C "\$APP_DIR/dist.next" && [ -f "\$APP_DIR/dist.next/index.html" ]; then
      if [ -d "\$APP_DIR/dist" ]; then
        mv "\$APP_DIR/dist" "\$APP_DIR/dist.prev"
      fi
      mv "\$APP_DIR/dist.next" "\$APP_DIR/dist"
      rm -rf "\$APP_DIR/dist.prev"
    else
      rm -rf "\$APP_DIR/dist.next"
    fi
  fi
  rm -f "\$TMP_TAR"

  if [ -n "\$PREV_SHA" ] && [ "\$PREV_SHA" != "\$NEW_SHA" ] && git -C "\$APP_DIR" diff --name-only "\$PREV_SHA" "\$NEW_SHA" -- scripts/factory/ .env.example | grep -q .; then
    bash "\$APP_DIR/scripts/factory/rehydrate.sh" --low-ram
    systemctl restart \
      exofactory-cbm.service \
      exofactory-ladybug.service \
      exofactory-decision.service \
      exofactory-archon.service \
      exofactory-gateway.service
  else
    systemctl restart exofactory-gateway.service
  fi

  if [ ! -f /run/exofactory-update.pending ] || [ "\$UPDATE_PASS" -ge 3 ]; then
    break
  fi
done
UPDATER
chmod 0750 /usr/local/sbin/exofactory-update.sh

cat > /etc/systemd/system/exofactory-update.service <<UNIT
[Unit]
Description=ExoFactory GitHub Webhook Auto-Updater
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/exofactory-update.sh
MemoryHigh=380M
MemoryMax=640M
UNIT

systemctl daemon-reload
systemctl restart \
  exofactory-cbm.service \
  exofactory-ladybug.service \
  exofactory-decision.service \
  exofactory-archon.service \
  exofactory-gateway.service

echo "[7/7] Generating SSE-safe reverse proxy templates..."
cat > "$PROXY_DIR/nginx-exofactory.conf" <<NGINX
# Subdomain HTTPS reverse proxy for ExoFactory Remote Gateway.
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

cat > "$PROXY_DIR/Caddyfile.exofactory" <<CADDY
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

# Non-destructive nginx subdomain drop-in (supports both Debian sites-available/sites-enabled and mainline conf.d layouts, with automatic rollback)
if command -v nginx >/dev/null 2>&1; then
  if [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
    NGINX_SITE="/etc/nginx/sites-available/${FACTORY_DOMAIN}.conf"
    NGINX_LINK="/etc/nginx/sites-enabled/${FACTORY_DOMAIN}.conf"
    if ! grep -Rqs "server_name.*${FACTORY_DOMAIN}" /etc/nginx/sites-enabled 2>/dev/null; then
      cp -f "$PROXY_DIR/nginx-exofactory.conf" "$NGINX_SITE"
      ln -sfn "$NGINX_SITE" "$NGINX_LINK"
      if nginx -t >/dev/null 2>&1; then
        systemctl reload nginx >/dev/null 2>&1 || true
        echo "Nginx drop-in enabled cleanly at $NGINX_LINK"
      else
        rm -f "$NGINX_LINK" "$NGINX_SITE"
        echo "Nginx test failed; rolled back drop-in so existing exosystems.net services remain untouched." >&2
      fi
    fi
  elif [ -d /etc/nginx/conf.d ]; then
    NGINX_CONFD="/etc/nginx/conf.d/${FACTORY_DOMAIN}.conf"
    if ! grep -Rqs "server_name.*${FACTORY_DOMAIN}" /etc/nginx/conf.d 2>/dev/null; then
      cp -f "$PROXY_DIR/nginx-exofactory.conf" "$NGINX_CONFD"
      if nginx -t >/dev/null 2>&1; then
        systemctl reload nginx >/dev/null 2>&1 || true
        echo "Nginx drop-in enabled cleanly at $NGINX_CONFD"
      else
        rm -f "$NGINX_CONFD"
        echo "Nginx test failed; rolled back drop-in so existing exosystems.net services remain untouched." >&2
      fi
    fi
  fi
fi

echo ""
echo "=================================================================="
echo "ExoFactory Remote Gateway setup complete."
echo "Local Gateway health check:"
curl -fsS "http://127.0.0.1:${GATEWAY_PORT}/api/gateway/health" || echo "(gateway still warming)"
echo ""
echo "Environment file (chmod 0600): $ENV_FILE"
echo "Nginx template: $PROXY_DIR/nginx-exofactory.conf"
echo "Caddy template: $PROXY_DIR/Caddyfile.exofactory"
echo "Set these two AI Studio Secrets:"
echo "  FACTORY_REMOTE_URL=https://${FACTORY_DOMAIN}${BASE_PREFIX}"
echo "  FACTORY_REMOTE_TOKEN=<value stored in FACTORY_REMOTE_TOKEN inside $ENV_FILE>"
echo "GitHub Push Webhook (for automatic updates on main pushes):"
echo "  Payload URL: https://${FACTORY_DOMAIN}${BASE_PREFIX}/api/github/webhook"
echo "  Secret: <value stored in GITHUB_WEBHOOK_SECRET inside $ENV_FILE>"
echo "=================================================================="
