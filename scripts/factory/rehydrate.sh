#!/usr/bin/env bash
set -euo pipefail

exec 9>/tmp/factory-rehydrate.lock
flock 9

# Keep ALL mutable runtime checkouts and configs outside /app/applet so AI Studio snapshots never collide.
RUNTIME_DIR="/root/.factory-runtime"
SEED_DIR="/app/applet/scripts/factory"
CACHE_DIR="/root/.factory-cache"
ARCHON_REV="1cfb8fc541580fe5edf15e9a504b572bc9bb45bb"
ARCHON_RELEASE_TAG="v0.11.1"
OPENCODE_VER="2.4.3"
OPENCODE_SHA256="1bf509e8055b00693bf14d1623fd74712a7c6c107565e2acf38044944e7535d7"

rm -rf /app/applet/.factory-runtime

mkdir -p \
  "$RUNTIME_DIR/bin" \
  "$RUNTIME_DIR/archon-home" \
  "$RUNTIME_DIR/opencode-config" \
  "$RUNTIME_DIR/private" \
  "$CACHE_DIR/bin" \
  "$CACHE_DIR/archon" \
  "$CACHE_DIR/ladybug-memory"
chmod 700 "$RUNTIME_DIR/private" || true

# Sync persistent factory scripts/configs into /root/.factory-runtime
if [ -d "$SEED_DIR" ]; then
  cp -f "$SEED_DIR/ladybug_memory_mcp.py" "$RUNTIME_DIR/bin/ladybug_memory_mcp.py"
  cp -f "$SEED_DIR/sync_ladybug_memory.py" "$RUNTIME_DIR/bin/sync_ladybug_memory.py"
  [ -f "$SEED_DIR/decision_mcp.py" ] && cp -f "$SEED_DIR/decision_mcp.py" "$RUNTIME_DIR/bin/decision_mcp.py"
  chmod +x "$RUNTIME_DIR/bin/ladybug_memory_mcp.py" "$RUNTIME_DIR/bin/sync_ladybug_memory.py"
  [ -f "$RUNTIME_DIR/bin/decision_mcp.py" ] && chmod +x "$RUNTIME_DIR/bin/decision_mcp.py"
  cp -f "$SEED_DIR/opencode.jsonc" "$RUNTIME_DIR/opencode-config/opencode.jsonc"
  [ -f "$RUNTIME_DIR/archon-home/config.yaml" ] || cp -f "$SEED_DIR/archon-config.yaml" "$RUNTIME_DIR/archon-home/config.yaml"
fi

[ -x /usr/local/bin/python ] || ln -sf /usr/bin/python3 /usr/local/bin/python

[ -L /root/.cache/codebase-memory-mcp ] && rm -f /root/.cache/codebase-memory-mcp
mkdir -p /root/.config /root/.cache/factory /root/.cache/codebase-memory-mcp
[ -d /root/.archon ] && [ ! -L /root/.archon ] && rm -rf /root/.archon
[ -d /root/.config/opencode ] && [ ! -L /root/.config/opencode ] && rm -rf /root/.config/opencode
[ -d /root/private ] && [ ! -L /root/private ] && rm -rf /root/private
ln -sfn "$RUNTIME_DIR/archon-home" /root/.archon
ln -sfn "$RUNTIME_DIR/opencode-config" /root/.config/opencode
ln -sfn "$RUNTIME_DIR/private" /root/private
ln -sfn "$CACHE_DIR/archon" /root/.cache/factory/archon

# Refresh ephemeral mode-0600 environment file in /root (never inside /app/applet)
python3 - <<'PY'
import glob, os, pathlib, shlex
vals = {}
for k in ("GEMINI_API_KEY", "GITHUB_PAT", "OPENCODE_API_KEY"):
    v = os.environ.get(k, "").strip()
    if v:
        vals[k] = v
for p in sorted(glob.glob("/proc/[0-9]*/environ")):
    if len(vals) == 3:
        break
    try:
        raw = open(p, "rb").read().split(b"\0")
        for entry in raw:
            for k in ("GEMINI_API_KEY", "GITHUB_PAT", "OPENCODE_API_KEY"):
                if k in vals:
                    continue
                prefix = (k + "=").encode()
                if entry.startswith(prefix):
                    v = entry.split(b"=", 1)[1].decode("utf-8", "ignore").strip()
                    if v:
                        vals[k] = v
    except Exception:
        pass
lines = [f"export {k}={shlex.quote(v)}" for k, v in sorted(vals.items())]
if "GITHUB_PAT" in vals:
    lines.append('export GITHUB_TOKEN="$GITHUB_PAT"')
    lines.append('export GH_TOKEN="$GITHUB_PAT"')
lines.append("export USER=root")
env_file = pathlib.Path("/root/.factory-env")
env_file.write_text("\n".join(lines) + "\n")
os.chmod(env_file, 0o600)
PY

if ! command -v jq >/dev/null 2>&1; then
  if curl -fsSL -o "$CACHE_DIR/bin/jq" "https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-amd64"; then
    chmod 0755 "$CACHE_DIR/bin/jq"
    ln -sf "$CACHE_DIR/bin/jq" /usr/local/bin/jq
  fi
fi

if ! command -v gh >/dev/null 2>&1; then
  TMP_GH=$(mktemp -d)
  GH_TAG=$(curl -fsSL "https://api.github.com/repos/cli/cli/releases/latest" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1 || true)
  GH_VER="${GH_TAG#v}"
  if [ -n "$GH_VER" ] && curl -fsSL -o "$TMP_GH/gh.tar.gz" "https://github.com/cli/cli/releases/download/${GH_TAG}/gh_${GH_VER}_linux_amd64.tar.gz"; then
    tar -xzf "$TMP_GH/gh.tar.gz" -C "$TMP_GH"
    GH_BIN=$(find "$TMP_GH" -type f -name "gh" | head -n 1 || true)
    if [ -n "$GH_BIN" ]; then
      cp "$GH_BIN" "$CACHE_DIR/bin/gh"
      chmod 0755 "$CACHE_DIR/bin/gh"
      ln -sf "$CACHE_DIR/bin/gh" /usr/local/bin/gh
      [ -e /usr/bin/gh ] || ln -sf "$CACHE_DIR/bin/gh" /usr/bin/gh
    fi
  fi
  rm -rf "$TMP_GH"
fi

if [ -f /root/.factory-env ]; then
  # shellcheck disable=SC1091
  . /root/.factory-env
fi

if command -v gh >/dev/null 2>&1 && [ -n "${GITHUB_PAT:-}" ]; then
  if ! gh auth status >/dev/null 2>&1; then
    env -u GH_TOKEN -u GITHUB_TOKEN gh auth login --with-token < <(printf "%s" "$GITHUB_PAT") >/dev/null 2>&1 || true
  fi
  gh auth setup-git >/dev/null 2>&1 || true
fi

# Ensure Excalidraw-rs is cloned into /root/.factory-runtime (never /app/applet)
if [ ! -d "$RUNTIME_DIR/Excalidraw-rs/.git" ]; then
  rm -rf "$RUNTIME_DIR/Excalidraw-rs.tmp"
  if git clone https://github.com/adamosophy/Excalidraw-rs.git "$RUNTIME_DIR/Excalidraw-rs.tmp" >/dev/null 2>&1; then
    [ -f "$RUNTIME_DIR/Excalidraw-rs/session.md" ] && cp "$RUNTIME_DIR/Excalidraw-rs/session.md" "$RUNTIME_DIR/Excalidraw-rs.tmp/session.md"
    rm -rf "$RUNTIME_DIR/Excalidraw-rs"
    mv "$RUNTIME_DIR/Excalidraw-rs.tmp" "$RUNTIME_DIR/Excalidraw-rs"
  else
    rm -rf "$RUNTIME_DIR/Excalidraw-rs.tmp"
  fi
fi

if [ -d "$RUNTIME_DIR/Excalidraw-rs/.git" ]; then
  if [ -n "$(git -C "$RUNTIME_DIR/Excalidraw-rs" status --porcelain --untracked-files=no 2>/dev/null || true)" ]; then
    git -C "$RUNTIME_DIR/Excalidraw-rs" checkout -- . >/dev/null 2>&1 || true
  fi
  if [ -f "/app/applet/docs/session.md" ]; then
    mkdir -p "$RUNTIME_DIR/Excalidraw-rs/docs"
    cp -f "/app/applet/docs/session.md" "$RUNTIME_DIR/Excalidraw-rs/docs/session.md"
  fi
  git -C "$RUNTIME_DIR/Excalidraw-rs" config user.name "adamosophy" || true
  git -C "$RUNTIME_DIR/Excalidraw-rs" config user.email "adamosophy@users.noreply.github.com" || true
  mkdir -p "$RUNTIME_DIR/Excalidraw-rs/.factory"
  cat > "$RUNTIME_DIR/Excalidraw-rs/.factory/consumer.json" <<JSON
{
  "revision": "$ARCHON_REV",
  "source": "$CACHE_DIR/archon/$ARCHON_REV",
  "bun": "/usr/local/bin/bun"
}
JSON
fi

ln -sfn "$RUNTIME_DIR/Excalidraw-rs" /root/Excalidraw-rs

if [ ! -x "$CACHE_DIR/bin/uv" ]; then
  curl -LsSf https://astral.sh/uv/install.sh | env UV_UNMANAGED_INSTALL="$CACHE_DIR/bin" sh >/dev/null 2>&1 || true
fi
[ -x "$CACHE_DIR/bin/uv" ] && ln -sf "$CACHE_DIR/bin/uv" /usr/local/bin/uv

# Enforce OpenCode v2.x (v2.4.3) — NEVER use https://opencode.ai/install (v1.x)
NEED_OC=0
if [ ! -x "$CACHE_DIR/bin/opencode" ]; then
  NEED_OC=1
else
  OC_ACTUAL=$("$CACHE_DIR/bin/opencode" --version 2>/dev/null || true)
  case "$OC_ACTUAL" in
    *"$OPENCODE_VER"*) NEED_OC=0 ;;
    *) NEED_OC=1 ;;
  esac
fi

if [ "$NEED_OC" = "1" ]; then
  TMP_OC=$(mktemp -d)
  if curl -fsSL -o "$TMP_OC/opencode.tar.gz" "https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VER}/opencode-linux-x64.tar.gz"; then
    ACTUAL=$(sha256sum "$TMP_OC/opencode.tar.gz" | awk '{print $1}')
    if [ "$ACTUAL" = "$OPENCODE_SHA256" ]; then
      tar -xzf "$TMP_OC/opencode.tar.gz" -C "$TMP_OC"
      BIN=$(find "$TMP_OC" -maxdepth 2 -type f -name "opencode" | head -n 1)
      if [ -n "$BIN" ]; then
        cp "$BIN" "$CACHE_DIR/bin/opencode"
        chmod 0755 "$CACHE_DIR/bin/opencode"
      fi
    fi
  fi
  rm -rf "$TMP_OC"
fi
[ -x "$CACHE_DIR/bin/opencode" ] && ln -sf "$CACHE_DIR/bin/opencode" /usr/local/bin/opencode

NEED_CBM=0
if ! /usr/local/bin/codebase-memory-mcp --version >/dev/null 2>&1; then
  NEED_CBM=1
fi

if [ "$NEED_CBM" = "1" ]; then
  TMP_CBM=$(mktemp -d)
  if curl -fsSL -o "$TMP_CBM/checksums.txt" "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/checksums.txt" && \
     curl -fsSL -o "$TMP_CBM/cbm.tar.gz" "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/codebase-memory-mcp-linux-amd64-portable.tar.gz"; then
    EXPECTED=$(grep "codebase-memory-mcp-linux-amd64-portable.tar.gz$" "$TMP_CBM/checksums.txt" | awk '{print $1}')
    ACTUAL=$(sha256sum "$TMP_CBM/cbm.tar.gz" | awk '{print $1}')
    if [ "$EXPECTED" = "$ACTUAL" ]; then
      tar -xzf "$TMP_CBM/cbm.tar.gz" -C "$TMP_CBM"
      BIN=$(find "$TMP_CBM" -maxdepth 2 -type f -name "codebase-memory-mcp*" | head -n 1)
      if [ -n "$BIN" ]; then
        cp "$BIN" /usr/local/bin/codebase-memory-mcp
        chmod 0755 /usr/local/bin/codebase-memory-mcp
        /usr/local/bin/codebase-memory-mcp config set ui_enabled false >/dev/null 2>&1 || true
      fi
    fi
  fi
  rm -rf "$TMP_CBM"
fi

if [ -x "$CACHE_DIR/bin/uv" ] && [ ! -x "$CACHE_DIR/ladybug-venv/bin/python" ]; then
  "$CACHE_DIR/bin/uv" venv "$CACHE_DIR/ladybug-venv" --python python3 >/dev/null 2>&1 || true
  "$CACHE_DIR/bin/uv" pip install --python "$CACHE_DIR/ladybug-venv/bin/python" mcp-server-ladybug==0.1.3 ladybug==0.23.0 >/dev/null 2>&1 || true
fi

if [ ! -d "$CACHE_DIR/excalidraw-upstream/.git" ]; then
  git clone --depth 1 https://github.com/excalidraw/excalidraw.git "$CACHE_DIR/excalidraw-upstream" >/dev/null 2>&1 || true
fi
[ -d "$CACHE_DIR/excalidraw-upstream" ] && ln -sfn "$CACHE_DIR/excalidraw-upstream" /root/excalidraw-upstream

if [ ! -d "$CACHE_DIR/archon/$ARCHON_REV/.git" ]; then
  git clone --filter=blob:none https://github.com/coleam00/Archon.git "$CACHE_DIR/archon/$ARCHON_REV" >/dev/null 2>&1 || true
  git -C "$CACHE_DIR/archon/$ARCHON_REV" checkout "$ARCHON_REV" >/dev/null 2>&1 || true
fi
if [ -d "$CACHE_DIR/archon/$ARCHON_REV" ] && [ ! -e "$CACHE_DIR/archon/$ARCHON_REV/node_modules/pino-pretty/package.json" ]; then
  (cd "$CACHE_DIR/archon/$ARCHON_REV" && (/usr/local/bin/bun install --frozen-lockfile >/dev/null 2>&1 || /usr/local/bin/bun install >/dev/null 2>&1 || true))
fi

# Download prebuilt Archon Web UI release asset instead of running heavy Vite build in 4 GB container
WEB_DIST="$CACHE_DIR/archon/$ARCHON_REV/packages/web/dist"
if [ -d "$CACHE_DIR/archon/$ARCHON_REV" ] && [ ! -f "$WEB_DIST/index.html" ]; then
  TMP_WEB=$(mktemp -d)
  if curl -fsSL -o "$TMP_WEB/checksums.txt" "https://github.com/coleam00/Archon/releases/download/${ARCHON_RELEASE_TAG}/checksums.txt" && \
     curl -fsSL -o "$TMP_WEB/archon-web.tar.gz" "https://github.com/coleam00/Archon/releases/download/${ARCHON_RELEASE_TAG}/archon-web.tar.gz"; then
    EXPECTED=$(grep "archon-web.tar.gz$" "$TMP_WEB/checksums.txt" | awk '{print $1}')
    ACTUAL=$(sha256sum "$TMP_WEB/archon-web.tar.gz" | awk '{print $1}')
    if [ -n "$EXPECTED" ] && [ "$EXPECTED" = "$ACTUAL" ]; then
      mkdir -p "$WEB_DIST"
      tar -xzf "$TMP_WEB/archon-web.tar.gz" -C "$TMP_WEB"
      if [ -f "$TMP_WEB/index.html" ]; then
        cp -a "$TMP_WEB"/. "$WEB_DIST/"
        rm -f "$WEB_DIST/checksums.txt" "$WEB_DIST/archon-web.tar.gz"
      elif [ -d "$TMP_WEB/dist" ] && [ -f "$TMP_WEB/dist/index.html" ]; then
        cp -a "$TMP_WEB/dist"/. "$WEB_DIST/"
      else
        INDEX_DIR=$(dirname "$(find "$TMP_WEB" -name "index.html" | head -n 1 || true)")
        [ -d "$INDEX_DIR" ] && cp -a "$INDEX_DIR"/. "$WEB_DIST/"
      fi
    fi
  fi
  rm -rf "$TMP_WEB"
fi

if [ -x /usr/local/bin/codebase-memory-mcp ]; then
  PROJECTS_OUT=$(/usr/local/bin/codebase-memory-mcp cli list_projects 2>/dev/null || true)
  if [ -d "$RUNTIME_DIR/Excalidraw-rs/.git" ] && ! echo "$PROJECTS_OUT" | grep -q "$RUNTIME_DIR/Excalidraw-rs"; then
    /usr/local/bin/codebase-memory-mcp cli index_repository --repo_path "$RUNTIME_DIR/Excalidraw-rs" >/dev/null 2>&1 || true
  fi
  if [ -d "/root/excalidraw-upstream/.git" ] && ! echo "$PROJECTS_OUT" | grep -q "excalidraw-upstream"; then
    /usr/local/bin/codebase-memory-mcp cli index_repository --repo_path /root/excalidraw-upstream >/dev/null 2>&1 || true
  fi
fi

if [ -x "$CACHE_DIR/ladybug-venv/bin/python" ] && [ ! -f "$CACHE_DIR/ladybug-memory/excalidraw-rs.lbug" ] && [ -f "$RUNTIME_DIR/bin/sync_ladybug_memory.py" ]; then
  "$CACHE_DIR/ladybug-venv/bin/python" "$RUNTIME_DIR/bin/sync_ladybug_memory.py" || true
fi

# Provision local Jev-equivalent System-1 decision model (SupersonicLabs/Julia-1-ONNX, Apache 2.0)
DECISION_MODEL_DIR="$CACHE_DIR/decision-model/julia-1-onnx"
mkdir -p "$DECISION_MODEL_DIR"
if [ -x "$CACHE_DIR/bin/uv" ] && [ ! -x "$CACHE_DIR/decision-venv/bin/python" ]; then
  "$CACHE_DIR/bin/uv" venv "$CACHE_DIR/decision-venv" --python python3 >/dev/null 2>&1 || true
  "$CACHE_DIR/bin/uv" pip install --python "$CACHE_DIR/decision-venv/bin/python" \
    onnxruntime tokenizers numpy "mcp>=1.9,<2" starlette uvicorn >/dev/null 2>&1 || true
fi

for f in tokenizer.json tokenizer_config.json model.onnx model.onnx.data; do
  if [ ! -s "$DECISION_MODEL_DIR/$f" ]; then
    TMP_F="$DECISION_MODEL_DIR/${f}.tmp"
    if curl -fsSL -o "$TMP_F" "https://huggingface.co/SupersonicLabs/Julia-1-ONNX/resolve/main/${f}"; then
      mv -f "$TMP_F" "$DECISION_MODEL_DIR/$f"
    else
      rm -f "$TMP_F"
    fi
  fi
done
