#!/usr/bin/env bash
set -euo pipefail

exec 200>/run/exofactory-update.lock
flock -x 200

ENV_FILE="${FACTORY_REMOTE_ENV_FILE:-/etc/exofactory/env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

APP_DIR="${APPLET_ROOT:-/opt/exofactory/app}"
RUNTIME_DIR="${FACTORY_RUNTIME_DIR:-/opt/exofactory/runtime}"
CACHE_DIR="${FACTORY_CACHE_DIR:-/opt/exofactory/cache}"
BASE_DIR="${FACTORY_BASE_DIR:-$(dirname "$APP_DIR")}"
FALLBACK_DIST_URL="${EXOFACTORY_DIST_URL:-https://github.com/adamosophy/Excalidraw-rs/releases/download/exofactory-dist/exofactory-dist.tar.gz}"
REPO_URL_VAL="${EXCALIDRAW_RS_REPO_URL:-https://github.com/adamosophy/Excalidraw-rs.git}"
ARCHON_PORT="${ARCHON_WEB_PORT:-3090}"
LAST_DIST_SHA_FILE="$CACHE_DIR/last-ui-dist.sha"

UPDATE_PASS=0
while :; do
  UPDATE_PASS=$((UPDATE_PASS + 1))
  rm -f /run/exofactory-update.pending

  PREV_SHA="${EXOFACTORY_ORIG_PREV_SHA:-$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || echo "")}"
  unset EXOFACTORY_ORIG_PREV_SHA
  git -C "$APP_DIR" config core.fileMode false
  git -C "$APP_DIR" fetch --depth 25 origin main
  git -C "$APP_DIR" reset --hard origin/main
  NEW_SHA=$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || echo "")

  # Keep /usr/local/sbin/exofactory-update.sh synchronized with the repository copy automatically.
  SELF_SCRIPT="$0"
  REPO_UPDATER="$APP_DIR/scripts/factory/exofactory-update.sh"
  if [ -z "${EXOFACTORY_UPDATER_REEXECED:-}" ] && [ -f "$REPO_UPDATER" ] && [ -f "$SELF_SCRIPT" ] && ! cmp -s "$REPO_UPDATER" "$SELF_SCRIPT"; then
    cp -f "$REPO_UPDATER" "${SELF_SCRIPT}.tmp"
    chmod 0750 "${SELF_SCRIPT}.tmp"
    mv -f "${SELF_SCRIPT}.tmp" "$SELF_SCRIPT"
    export EXOFACTORY_UPDATER_REEXECED=1
    export EXOFACTORY_ORIG_PREV_SHA="$PREV_SHA"
    exec "$SELF_SCRIPT"
  fi

  if [ -d "$RUNTIME_DIR/Excalidraw-rs/.git" ]; then
    git -C "$RUNTIME_DIR/Excalidraw-rs" config core.fileMode false >/dev/null 2>&1 || true
    git -C "$RUNTIME_DIR/Excalidraw-rs" fetch --depth 25 origin main >/dev/null 2>&1 || true
    git -C "$RUNTIME_DIR/Excalidraw-rs" checkout -- . >/dev/null 2>&1 || true
    git -C "$RUNTIME_DIR/Excalidraw-rs" reset --hard origin/main >/dev/null 2>&1 || true
  fi

  mkdir -p "$RUNTIME_DIR/bin" "$RUNTIME_DIR/opencode-config" "$CACHE_DIR"
  cp -f "$APP_DIR/scripts/factory/ladybug_memory_mcp.py" "$RUNTIME_DIR/bin/"
  cp -f "$APP_DIR/scripts/factory/session_dbos.py" "$RUNTIME_DIR/bin/"
  cp -f "$APP_DIR/scripts/factory/decision_mcp.py" "$RUNTIME_DIR/bin/"
  cp -f "$APP_DIR/scripts/factory/sync_ladybug_memory.py" "$RUNTIME_DIR/bin/"
  cp -f "$APP_DIR/scripts/factory/record_tool_inventory.py" "$RUNTIME_DIR/bin/"
  cp -f "$APP_DIR/scripts/factory/archon-config.yaml" "$RUNTIME_DIR/archon-home/config.yaml" 2>/dev/null || true
  ARCHON_CUR_FOR_PLUGIN=$(readlink -f "$CACHE_DIR/archon/current" 2>/dev/null || true)
  if [ -n "$ARCHON_CUR_FOR_PLUGIN" ] && [ -f "$APP_DIR/scripts/factory/archon-opencode-plugin/install-plugin.ts" ] && [ -x /usr/local/bin/bun ]; then
    /usr/local/bin/bun --no-env-file "$APP_DIR/scripts/factory/archon-opencode-plugin/install-plugin.ts" "$RUNTIME_DIR/archon-home/plugins" "$ARCHON_CUR_FOR_PLUGIN" >>"$CACHE_DIR/archon-install.log" 2>&1 || true
  fi

  if [ ! -d "$BASE_DIR/gateway-deps/node_modules/express" ] || ! grep -qE '"express":\s*"\^?5\.' "$BASE_DIR/gateway-deps/package.json" 2>/dev/null; then
    printf '{"name":"exofactory-gateway-deps","private":true}\n' > "$BASE_DIR/gateway-deps/package.json"
    (cd "$BASE_DIR/gateway-deps" && /usr/local/bin/bun add express@latest --production >/dev/null)
  fi
  ln -sfn "$BASE_DIR/gateway-deps/node_modules" "$APP_DIR/node_modules"

  HAS_EXISTING_DIST=0
  [ -f "$APP_DIR/dist/index.html" ] && HAS_EXISTING_DIST=1
  LAST_DIST_SHA=$(cat "$LAST_DIST_SHA_FILE" 2>/dev/null || echo "")

  RESOLVED_LINE=$(python3 - "$REPO_URL_VAL" "$NEW_SHA" "$FALLBACK_DIST_URL" "$HAS_EXISTING_DIST" <<'PY'
import json, os, re, sys, urllib.request

repo_url, target_sha, fallback_url, has_existing_dist = sys.argv[1:5]
m = re.search(r'github\.com[:/]([^/]+/[^/.]+?)(?:\.git)?$', repo_url.strip())
repo_slug = m.group(1) if m else "adamosophy/Excalidraw-rs"
stamped_name = f"exofactory-dist-{target_sha}.tar.gz" if target_sha else ""
chosen_url = ""
expected_digest = ""
matched_kind = ""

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
    if match:
        matched_kind = "stamped"
    elif has_existing_dist != "1":
        # Never overwrite a working dist with an older un-stamped archive when Deploy ExoFactory is still building target_sha.
        match = next((a for a in assets if a.get("name") == "exofactory-dist.tar.gz"), None)
        if match:
            matched_kind = "fallback"
    if match:
        chosen_url = str(match.get("browser_download_url") or "")
        expected_digest = str(match.get("digest") or "")
except Exception:
    pass

if not chosen_url and has_existing_dist != "1":
    chosen_url = fallback_url
    matched_kind = "fallback"

print(f"{chosen_url}\t{expected_digest}\t{matched_kind}")
PY
)
  DIST_URL=$(printf '%s' "$RESOLVED_LINE" | cut -f1)
  EXPECTED_DIGEST=$(printf '%s' "$RESOLVED_LINE" | cut -f2)
  MATCHED_KIND=$(printf '%s' "$RESOLVED_LINE" | cut -f3)

  DIST_UPDATED=0
  if [ -n "$DIST_URL" ] && { [ "$MATCHED_KIND" != "stamped" ] || [ "$LAST_DIST_SHA" != "$NEW_SHA" ] || [ "$HAS_EXISTING_DIST" = "0" ]; }; then
    TMP_TAR="/tmp/exofactory-dist.$$.tar.gz"
    if curl -fsSL --retry 2 --max-time 60 "$DIST_URL" -o "$TMP_TAR"; then
      if [ -n "$EXPECTED_DIGEST" ]; then
        ACTUAL_DIGEST="sha256:$(sha256sum "$TMP_TAR" | awk '{print $1}')"
        if [ "$ACTUAL_DIGEST" != "$EXPECTED_DIGEST" ]; then
          rm -f "$TMP_TAR"
          echo "ERROR: Web UI bundle checksum mismatch for $DIST_URL (got $ACTUAL_DIGEST, expected $EXPECTED_DIGEST)" >&2
          exit 1
        fi
      fi
      rm -rf "$APP_DIR/dist.next" "$APP_DIR/dist.prev"
      mkdir -p "$APP_DIR/dist.next"
      if tar -xzf "$TMP_TAR" -C "$APP_DIR/dist.next" && [ -f "$APP_DIR/dist.next/index.html" ]; then
        if [ -d "$APP_DIR/dist" ]; then
          mv "$APP_DIR/dist" "$APP_DIR/dist.prev"
        fi
        mv "$APP_DIR/dist.next" "$APP_DIR/dist"
        rm -rf "$APP_DIR/dist.prev"
        DIST_UPDATED=1
        if [ "$MATCHED_KIND" = "stamped" ] && [ -n "$NEW_SHA" ]; then
          printf "%s\n" "$NEW_SHA" > "$LAST_DIST_SHA_FILE"
        fi
      else
        rm -rf "$APP_DIR/dist.next"
      fi
    fi
    rm -f "$TMP_TAR"
  fi

  if [ -n "$PREV_SHA" ] && [ "$PREV_SHA" != "$NEW_SHA" ] && git -C "$APP_DIR" diff --name-only "$PREV_SHA" "$NEW_SHA" -- scripts/factory/ .env.example | grep -q .; then
    bash "$APP_DIR/scripts/factory/rehydrate.sh" --low-ram
    systemctl restart \
      exofactory-cbm.service \
      exofactory-ladybug.service \
      exofactory-decision.service \
      exofactory-archon.service \
      exofactory-gateway.service
  elif [ "$PREV_SHA" != "$NEW_SHA" ] || [ "$DIST_UPDATED" = "1" ]; then
    systemctl restart exofactory-gateway.service
  fi

  if [ ! -f /run/exofactory-update.pending ] || [ "$UPDATE_PASS" -ge 3 ]; then
    break
  fi
done
