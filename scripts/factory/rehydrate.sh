#!/usr/bin/env bash
set -euo pipefail

exec 9>"${FACTORY_REHYDRATE_LOCK:-/tmp/factory-rehydrate.lock}"
flock 9

UPGRADE_FORCE=0
CHECK_ONLY=0
LOW_RAM="${FACTORY_LOW_RAM:-0}"
for arg in "$@"; do
  case "$arg" in
    --upgrade) UPGRADE_FORCE=1 ;;
    --check-only) CHECK_ONLY=1 ;;
    --low-ram) LOW_RAM=1 ;;
  esac
done
[ "${FACTORY_UPGRADE:-0}" = "1" ] && UPGRADE_FORCE=1
export FACTORY_LOW_RAM="$LOW_RAM"

if [ "$LOW_RAM" = "1" ]; then
  export UV_CONCURRENT_DOWNLOADS="${UV_CONCURRENT_DOWNLOADS:-2}"
  export BUN_CONFIG_MAX_HTTP_REQUESTS="${BUN_CONFIG_MAX_HTTP_REQUESTS:-4}"
  export RANGE_WORKERS="${RANGE_WORKERS:-4}"
else
  export RANGE_WORKERS="${RANGE_WORKERS:-12}"
fi

# Keep ALL mutable runtime checkouts and configs outside workspace snapshots.
FACTORY_HOME="${FACTORY_HOME:-/root}"
RUNTIME_DIR="${FACTORY_RUNTIME_DIR:-/root/.factory-runtime}"
APPLET_ROOT="${APPLET_ROOT:-/app/applet}"
SEED_DIR="${FACTORY_SEED_DIR:-$APPLET_ROOT/scripts/factory}"
CACHE_DIR="${FACTORY_CACHE_DIR:-/root/.factory-cache}"
ENV_FILE="${FACTORY_REMOTE_ENV_FILE:-$FACTORY_HOME/.factory-env}"
CBM_CACHE_DIR="${XDG_CACHE_HOME:-$FACTORY_HOME/.cache}/codebase-memory-mcp"
UPGRADED_FLAG_FILE="${FACTORY_UPGRADED_FLAG:-/tmp/factory-upgraded.flag}"
UPGRADE_STAMP_FILE="$CACHE_DIR/last-upgrade-check.ts"
UPGRADE_TTL_SEC=21600

WORK_STATUS_DIR=$(mktemp -d /tmp/factory-rehydrate-status.XXXXXX)
CBM_KEEPALIVE_PID=""
cleanup_rehydrate() {
  if [ -n "${CBM_KEEPALIVE_PID:-}" ]; then
    kill "$CBM_KEEPALIVE_PID" >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK_STATUS_DIR" >/dev/null 2>&1 || true
}
trap cleanup_rehydrate EXIT

mark_upgraded() {
  printf "1\n" > "$WORK_STATUS_DIR/upgraded.$1"
}

rm -rf "$APPLET_ROOT/.factory-runtime"

mkdir -p \
  "$RUNTIME_DIR/bin" \
  "$RUNTIME_DIR/archon-home" \
  "$RUNTIME_DIR/opencode-config" \
  "$RUNTIME_DIR/private" \
  "$CACHE_DIR/bin" \
  "$CACHE_DIR/archon" \
  "$CACHE_DIR/ladybug-memory" \
  "$CACHE_DIR/decision-model/julia-1-onnx"
chmod 700 "$RUNTIME_DIR/private" || true
ARCHON_INSTALL_LOG="$CACHE_DIR/archon-install.log"

# Sync persistent factory scripts/configs into RUNTIME_DIR
if [ -d "$SEED_DIR" ]; then
  for script_name in ladybug_memory_mcp.py session_dbos.py sync_ladybug_memory.py decision_mcp.py record_tool_inventory.py; do
    if [ -f "$SEED_DIR/$script_name" ]; then
      cp -f "$SEED_DIR/$script_name" "$RUNTIME_DIR/bin/$script_name"
      chmod +x "$RUNTIME_DIR/bin/$script_name"
    fi
  done
  cp -f "$SEED_DIR/opencode.jsonc" "$RUNTIME_DIR/opencode-config/opencode.jsonc"
  [ -f "$RUNTIME_DIR/archon-home/config.yaml" ] || cp -f "$SEED_DIR/archon-config.yaml" "$RUNTIME_DIR/archon-home/config.yaml"
fi

[ -x /usr/local/bin/python ] || ln -sf /usr/bin/python3 /usr/local/bin/python || true

[ -L "$CBM_CACHE_DIR" ] && rm -f "$CBM_CACHE_DIR"
mkdir -p "$FACTORY_HOME/.config" "$FACTORY_HOME/.cache/factory" "$CBM_CACHE_DIR"
# Remove stale 0-byte staging files left behind by interrupted container resets
find "$CBM_CACHE_DIR" -maxdepth 1 -name '*.stage.*' -size 0 -delete >/dev/null 2>&1 || true

[ -d "$FACTORY_HOME/.archon" ] && [ ! -L "$FACTORY_HOME/.archon" ] && rm -rf "$FACTORY_HOME/.archon"
[ -d "$FACTORY_HOME/.config/opencode" ] && [ ! -L "$FACTORY_HOME/.config/opencode" ] && rm -rf "$FACTORY_HOME/.config/opencode"
[ -d "$FACTORY_HOME/private" ] && [ ! -L "$FACTORY_HOME/private" ] && rm -rf "$FACTORY_HOME/private"
ln -sfn "$RUNTIME_DIR/archon-home" "$FACTORY_HOME/.archon"
ln -sfn "$RUNTIME_DIR/opencode-config" "$FACTORY_HOME/.config/opencode"
ln -sfn "$RUNTIME_DIR/private" "$FACTORY_HOME/private"
ln -sfn "$CACHE_DIR/archon" "$FACTORY_HOME/.cache/factory/archon"

# Refresh mode-0600 environment file outside applet snapshot (skip overwrite if externally managed systemd env)
if [ -z "${FACTORY_REMOTE_ENV_FILE:-}" ] || [ ! -s "$ENV_FILE" ]; then
  FACTORY_ENV_OUT="$ENV_FILE" python3 - <<'PY'
import glob, os, pathlib, shlex
vals = {}
EXPORT_KEYS = (
    "GEMINI_API_KEY",
    "GITHUB_PAT",
    "OPENCODE_API_KEY",
    "DBOS_DATABASE_URL",
    "NEON_API_KEY",
    "NEON_PROJECT_ID",
    "NEON_BRANCH_NAME",
    "NEON_DATABASE_NAME",
    "NEON_ROLE_NAME",
)
for k in EXPORT_KEYS:
    v = os.environ.get(k, "").strip()
    if v:
        vals[k] = v
for p in sorted(glob.glob("/proc/[0-9]*/environ")):
    if len(vals) == len(EXPORT_KEYS):
        break
    try:
        raw = open(p, "rb").read().split(b"\0")
        for entry in raw:
            for k in EXPORT_KEYS:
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
lines.append(f'export XDG_CONFIG_HOME={shlex.quote(os.environ.get("FACTORY_HOME", "/root") + "/.config")}')
lines.append(f'export OPENCODE_CONFIG_DIR={shlex.quote(os.environ.get("RUNTIME_DIR", os.environ.get("FACTORY_RUNTIME_DIR", "/root/.factory-runtime")) + "/opencode-config")}')
lines.append(f'export OPENCODE_CONFIG={shlex.quote(os.environ.get("RUNTIME_DIR", os.environ.get("FACTORY_RUNTIME_DIR", "/root/.factory-runtime")) + "/opencode-config/opencode.jsonc")}')
lines.append("export USER=root")
env_file = pathlib.Path(os.environ["FACTORY_ENV_OUT"])
env_file.parent.mkdir(parents=True, exist_ok=True)
env_file.write_text("\n".join(lines) + "\n")
os.chmod(env_file, 0o600)
PY
fi

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

CHECK_UPDATES=0
NOW_EPOCH=$(date +%s)
if [ "$UPGRADE_FORCE" = "1" ]; then
  # Only explicit owner-approved --upgrade overwrites existing installed tool versions.
  CHECK_UPDATES=1
fi
DISCOVER_UPDATES=0
if [ "$CHECK_ONLY" = "1" ] || [ ! -f "$UPGRADE_STAMP_FILE" ]; then
  DISCOVER_UPDATES=1
else
  LAST_CHECK=$(cat "$UPGRADE_STAMP_FILE" 2>/dev/null || echo 0)
  if [ $((NOW_EPOCH - ${LAST_CHECK:-0})) -ge "$UPGRADE_TTL_SEC" ]; then
    DISCOVER_UPDATES=1
  fi
fi

# Resolve latest upstream releases concurrently (~0.5s) across GitHub, PyPI, and HuggingFace
UPSTREAM_META_JSON=$(python3 - <<'PY'
from concurrent.futures import ThreadPoolExecutor
import json, os, urllib.request

token = os.environ.get("GITHUB_PAT") or os.environ.get("GH_TOKEN") or ""
def fetch_json(url):
    headers = {"User-Agent": "Excalidraw-rs-Factory/2.0", "Accept": "application/json"}
    if "api.github.com" in url:
        headers["Accept"] = "application/vnd.github+json"
        if token:
            headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode())

def fetch_gh(item):
    key, repo = item
    try:
        rel = fetch_json(f"https://api.github.com/repos/{repo}/releases/latest")
        tag = rel.get("tag_name") or ""
        entry = {
            "tag": tag,
            "publishedAt": rel.get("published_at") or "",
            "assets": {a["name"]: a["browser_download_url"] for a in rel.get("assets", [])},
        }
        if key == "archon" and tag:
            ref = fetch_json(f"https://api.github.com/repos/{repo}/git/ref/tags/{tag}")
            obj = ref.get("object", {})
            if obj.get("type") == "tag" and obj.get("url"):
                tag_obj = fetch_json(obj["url"])
                entry["revision"] = tag_obj.get("object", {}).get("sha", "")
            else:
                entry["revision"] = obj.get("sha", "")
        return key, entry
    except Exception:
        return key, None

def fetch_pypi(item):
    key, pkg = item
    try:
        data = fetch_json(f"https://pypi.org/pypi/{pkg}/json")
        ver = str((data.get("info") or {}).get("version") or "").strip()
        if not ver:
            return key, None
        return key, {
            "version": ver,
            "tag": f"v{ver}" if not ver.startswith("v") else ver,
            "releaseUrl": f"https://pypi.org/project/{pkg}/#history",
        }
    except Exception:
        return key, None

def fetch_hf():
    try:
        hf = fetch_json("https://huggingface.co/api/models/SupersonicLabs/Julia-1-ONNX")
        return "julia-1-onnx", {"sha": hf.get("sha", ""), "lastModified": hf.get("lastModified", "")}
    except Exception:
        return "julia-1-onnx", None

repos = [
    ("archon", "coleam00/Archon"),
    ("opencode", "anomalyco/opencode"),
    ("codebase-memory-mcp", "DeusData/codebase-memory-mcp"),
    ("gh", "cli/cli"),
    ("jq", "jqlang/jq"),
    ("uv", "astral-sh/uv"),
]
pypi_pkgs = [
    ("ladybug", "ladybug"),
    ("mcp-sdk", "mcp"),
    ("onnxruntime", "onnxruntime"),
]
meta = {}
with ThreadPoolExecutor(max_workers=10) as ex:
    futs = [ex.submit(fetch_gh, r) for r in repos] + [ex.submit(fetch_pypi, p) for p in pypi_pkgs] + [ex.submit(fetch_hf)]
    for f in futs:
        k, v = f.result()
        if v is not None:
            meta[k] = v

print(json.dumps(meta))
PY
)

meta_field() {
  python3 -c 'import json, sys
d = json.loads(sys.argv[1]) if sys.argv[1] else {}
cur = d
for k in sys.argv[2:]:
    cur = cur.get(k, {}) if isinstance(cur, dict) else ""
print(cur if isinstance(cur, str) else "")' "$UPSTREAM_META_JSON" "$@"
}

QUEUED_UPGRADES_FILE="$CACHE_DIR/queued-upgrades.json"
if [ "$DISCOVER_UPDATES" = "1" ] || [ "$CHECK_UPDATES" = "1" ]; then
  UPSTREAM_META_JSON="$UPSTREAM_META_JSON" CACHE_DIR="$CACHE_DIR" QUEUED_UPGRADES_FILE="$QUEUED_UPGRADES_FILE" python3 - <<'PY'
import datetime, json, os, pathlib, re, shutil, subprocess

cache_dir = pathlib.Path(os.environ["CACHE_DIR"])
queued_path = pathlib.Path(os.environ["QUEUED_UPGRADES_FILE"])
upstream = json.loads(os.environ.get("UPSTREAM_META_JSON") or "{}")
now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

def cmd_ver(argv):
    try:
        res = subprocess.run(argv, capture_output=True, text=True, timeout=5, check=False)
        return (res.stdout or res.stderr or "").strip()
    except Exception:
        return ""

def venv_pkg_ver(py_path, pkg):
    if not py_path.is_file():
        return ""
    return cmd_ver([
        str(py_path),
        "-c",
        f"import importlib.metadata as m; print(m.version({pkg!r}))",
    ])

def norm_ver(raw):
    m = re.search(r"(\d+\.\d+(?:\.\d+)*)", raw or "")
    return m.group(1) if m else (raw or "").strip().lstrip("v")

queued = []

# 1. Archon check
archon_up = upstream.get("archon") or {}
archon_cur_file = cache_dir / "archon/current.json"
if archon_up.get("tag") and archon_cur_file.is_file():
    try:
        cur = json.loads(archon_cur_file.read_text(encoding="utf-8"))
        cur_tag = str(cur.get("tag") or "")
        cur_rev = str(cur.get("revision") or "")
        if cur_rev and archon_up.get("revision") and cur_rev != archon_up["revision"]:
            queued.append({
                "toolId": "archon",
                "toolName": "Archon",
                "currentVersion": f"{cur_tag} ({cur_rev[:7]})" if cur_tag else cur_rev[:7],
                "availableVersion": f"{archon_up['tag']} ({archon_up['revision'][:7]})",
                "upstream": "github:coleam00/Archon",
                "releaseUrl": f"https://github.com/coleam00/Archon/releases/tag/{archon_up['tag']}",
                "detectedAt": now,
            })
    except Exception:
        pass

# 2. OpenCode check
oc_up = upstream.get("opencode") or {}
oc_bin = cache_dir / "bin/opencode"
if oc_up.get("tag") and oc_bin.is_file():
    oc_cur = cmd_ver([str(oc_bin), "--version"])
    if norm_ver(oc_cur) != norm_ver(oc_up["tag"]):
        queued.append({
            "toolId": "opencode",
            "toolName": "OpenCode CLI",
            "currentVersion": oc_cur or "installed",
            "availableVersion": oc_up["tag"],
            "upstream": "github:anomalyco/opencode",
            "releaseUrl": f"https://github.com/anomalyco/opencode/releases/tag/{oc_up['tag']}",
            "detectedAt": now,
        })

# 3. Codebase memory check
cbm_up = upstream.get("codebase-memory-mcp") or {}
cbm_bin = pathlib.Path("/usr/local/bin/codebase-memory-mcp")
if cbm_up.get("tag") and cbm_bin.is_file():
    cbm_cur = cmd_ver([str(cbm_bin), "--version"])
    if norm_ver(cbm_cur) != norm_ver(cbm_up["tag"]):
        queued.append({
            "toolId": "codebase-memory-mcp",
            "toolName": "Code Structure Indexer",
            "currentVersion": cbm_cur or "installed",
            "availableVersion": cbm_up["tag"],
            "upstream": "github:DeusData/codebase-memory-mcp",
            "releaseUrl": f"https://github.com/DeusData/codebase-memory-mcp/releases/tag/{cbm_up['tag']}",
            "detectedAt": now,
        })

# 4. LadybugDB (Python SDK) check
lb_up = upstream.get("ladybug") or {}
lb_py = cache_dir / "ladybug-venv/bin/python"
if lb_up.get("version") and lb_py.is_file():
    lb_cur = venv_pkg_ver(lb_py, "ladybug")
    if lb_cur and norm_ver(lb_cur) != norm_ver(lb_up["version"]):
        queued.append({
            "toolId": "ladybug",
            "toolName": "LadybugDB (Python SDK)",
            "currentVersion": f"v{lb_cur}" if not lb_cur.startswith("v") else lb_cur,
            "availableVersion": lb_up["tag"],
            "upstream": "pypi:ladybug",
            "releaseUrl": lb_up.get("releaseUrl") or "https://pypi.org/project/ladybug/#history",
            "detectedAt": now,
        })

# 5. Python MCP SDK check
mcp_up = upstream.get("mcp-sdk") or {}
dec_py = cache_dir / "decision-venv/bin/python"
if mcp_up.get("version") and (dec_py.is_file() or lb_py.is_file()):
    mcp_cur = venv_pkg_ver(dec_py, "mcp") or venv_pkg_ver(lb_py, "mcp")
    if mcp_cur and norm_ver(mcp_cur) != norm_ver(mcp_up["version"]):
        queued.append({
            "toolId": "mcp-sdk",
            "toolName": "Python MCP SDK",
            "currentVersion": f"v{mcp_cur}" if not mcp_cur.startswith("v") else mcp_cur,
            "availableVersion": mcp_up["tag"],
            "upstream": "pypi:mcp",
            "releaseUrl": mcp_up.get("releaseUrl") or "https://pypi.org/project/mcp/#history",
            "detectedAt": now,
        })

# 6. Julia-1-ONNX check
j_up = upstream.get("julia-1-onnx") or {}
j_sha_file = cache_dir / "decision-model/julia-1-onnx/.upstream-sha"
if j_up.get("sha") and j_sha_file.is_file():
    j_cur = j_sha_file.read_text(encoding="utf-8").strip()
    if j_cur and j_cur != j_up["sha"]:
        queued.append({
            "toolId": "julia-1-onnx",
            "toolName": "Decision Evaluator Model",
            "currentVersion": f"sha:{j_cur[:12]}",
            "availableVersion": f"sha:{j_up['sha'][:12]}",
            "upstream": "huggingface:SupersonicLabs/Julia-1-ONNX",
            "releaseUrl": "https://huggingface.co/SupersonicLabs/Julia-1-ONNX/commits/main",
            "detectedAt": now,
        })

# 7. ONNX Runtime check
ort_up = upstream.get("onnxruntime") or {}
if ort_up.get("version") and dec_py.is_file():
    ort_cur = venv_pkg_ver(dec_py, "onnxruntime")
    if ort_cur and norm_ver(ort_cur) != norm_ver(ort_up["version"]):
        queued.append({
            "toolId": "onnxruntime",
            "toolName": "ONNX Runtime",
            "currentVersion": f"v{ort_cur}" if not ort_cur.startswith("v") else ort_cur,
            "availableVersion": ort_up["tag"],
            "upstream": "pypi:onnxruntime",
            "releaseUrl": ort_up.get("releaseUrl") or "https://pypi.org/project/onnxruntime/#history",
            "detectedAt": now,
        })

# 8. GitHub CLI (gh) check
gh_up = upstream.get("gh") or {}
gh_bin = pathlib.Path(shutil.which("gh") or "/usr/local/bin/gh")
if gh_up.get("tag") and gh_bin.is_file():
    gh_cur = (cmd_ver([str(gh_bin), "--version"]).splitlines() or [""])[0]
    if norm_ver(gh_cur) != norm_ver(gh_up["tag"]):
        queued.append({
            "toolId": "gh",
            "toolName": "GitHub CLI (gh)",
            "currentVersion": f"v{norm_ver(gh_cur)}" if norm_ver(gh_cur) else (gh_cur or "installed"),
            "availableVersion": gh_up["tag"],
            "upstream": "github:cli/cli",
            "releaseUrl": f"https://github.com/cli/cli/releases/tag/{gh_up['tag']}",
            "detectedAt": now,
        })

# 9. jq JSON Processor check
jq_up = upstream.get("jq") or {}
jq_bin = pathlib.Path(shutil.which("jq") or "/usr/local/bin/jq")
if jq_up.get("tag") and jq_bin.is_file():
    jq_cur = cmd_ver([str(jq_bin), "--version"])
    if norm_ver(jq_cur) != norm_ver(jq_up["tag"]):
        queued.append({
            "toolId": "jq",
            "toolName": "jq JSON Processor",
            "currentVersion": f"v{norm_ver(jq_cur)}" if norm_ver(jq_cur) else (jq_cur or "installed"),
            "availableVersion": jq_up["tag"],
            "upstream": "github:jqlang/jq",
            "releaseUrl": f"https://github.com/jqlang/jq/releases/tag/{jq_up['tag']}",
            "detectedAt": now,
        })

# 10. uv Package Manager check
uv_up = upstream.get("uv") or {}
uv_bin = cache_dir / "bin/uv"
if not uv_bin.is_file():
    uv_bin = pathlib.Path(shutil.which("uv") or "/usr/local/bin/uv")
if uv_up.get("tag") and uv_bin.is_file():
    uv_cur = cmd_ver([str(uv_bin), "--version"])
    if norm_ver(uv_cur) != norm_ver(uv_up["tag"]):
        avail_tag = uv_up["tag"] if str(uv_up["tag"]).startswith("v") else f"v{uv_up['tag']}"
        queued.append({
            "toolId": "uv",
            "toolName": "uv Package Manager",
            "currentVersion": f"v{norm_ver(uv_cur)}" if norm_ver(uv_cur) else (uv_cur or "installed"),
            "availableVersion": avail_tag,
            "upstream": "github:astral-sh/uv",
            "releaseUrl": f"https://github.com/astral-sh/uv/releases/tag/{uv_up['tag'].lstrip('v')}",
            "detectedAt": now,
        })

queued_path.parent.mkdir(parents=True, exist_ok=True)
queued_path.write_text(json.dumps({"checkedAt": now, "queued": queued}, indent=2) + "\n", encoding="utf-8")
PY
fi

if [ "$CHECK_ONLY" = "1" ] && [ "$UPGRADE_FORCE" = "0" ]; then
  if [ -x "$RUNTIME_DIR/bin/record_tool_inventory.py" ]; then
    APPLET_ROOT="$APPLET_ROOT" EXCALIDRAW_RS_ROOT="$RUNTIME_DIR/Excalidraw-rs" FACTORY_CACHE_DIR="$CACHE_DIR" \
      python3 "$RUNTIME_DIR/bin/record_tool_inventory.py" >/dev/null 2>&1 || true
  fi
  printf "%s\n" "$NOW_EPOCH" > "$UPGRADE_STAMP_FILE"
  exit 0
fi

# ==============================================================================
# PHASE 1: Core Lightweight CLIs + Primary Repo + LadybugDB Memory (Parallel)
# Goal: Bring LadybugDB (:3177), codebase-memory, and Excalidraw-rs live fast.
# ==============================================================================

# 1a. jq
(
  JQ_LATEST_TAG=$(meta_field jq tag)
  JQ_CUR=$(jq --version 2>/dev/null || true)
  NEED_JQ=0
  if ! command -v jq >/dev/null 2>&1; then
    NEED_JQ=1
  elif [ "$CHECK_UPDATES" = "1" ] && [ -n "$JQ_LATEST_TAG" ] && [ "$JQ_CUR" != "$JQ_LATEST_TAG" ]; then
    NEED_JQ=1
  fi
  if [ "$NEED_JQ" = "1" ]; then
    JQ_URL=$(meta_field jq assets jq-linux-amd64)
    [ -z "$JQ_URL" ] && [ -n "$JQ_LATEST_TAG" ] && JQ_URL="https://github.com/jqlang/jq/releases/download/${JQ_LATEST_TAG}/jq-linux-amd64"
    if [ -n "$JQ_URL" ] && curl -fsSL --retry 3 --retry-delay 1 -o "$CACHE_DIR/bin/jq.tmp" "$JQ_URL"; then
      chmod 0755 "$CACHE_DIR/bin/jq.tmp"
      mv -f "$CACHE_DIR/bin/jq.tmp" "$CACHE_DIR/bin/jq"
      ln -sf "$CACHE_DIR/bin/jq" /usr/local/bin/jq
      mark_upgraded "jq"
    else
      rm -f "$CACHE_DIR/bin/jq.tmp"
    fi
  fi
) &
PID_JQ=$!

# 1b. GitHub CLI (gh)
(
  GH_LATEST_TAG=$(meta_field gh tag)
  GH_CUR=$(gh --version 2>/dev/null | head -n 1 || true)
  NEED_GH=0
  if ! command -v gh >/dev/null 2>&1; then
    NEED_GH=1
  elif [ "$CHECK_UPDATES" = "1" ] && [ -n "$GH_LATEST_TAG" ]; then
    case "$GH_CUR" in
      *"${GH_LATEST_TAG#v}"*) NEED_GH=0 ;;
      *) NEED_GH=1 ;;
    esac
  fi
  if [ "$NEED_GH" = "1" ] && [ -n "$GH_LATEST_TAG" ]; then
    GH_VER="${GH_LATEST_TAG#v}"
    TMP_GH=$(mktemp -d)
    if curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_GH/checksums.txt" "https://github.com/cli/cli/releases/download/${GH_LATEST_TAG}/gh_${GH_VER}_checksums.txt" && \
       curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_GH/gh.tar.gz" "https://github.com/cli/cli/releases/download/${GH_LATEST_TAG}/gh_${GH_VER}_linux_amd64.tar.gz"; then
      EXPECTED=$(grep "gh_${GH_VER}_linux_amd64.tar.gz$" "$TMP_GH/checksums.txt" | awk '{print $1}')
      ACTUAL=$(sha256sum "$TMP_GH/gh.tar.gz" | awk '{print $1}')
      if [ -n "$EXPECTED" ] && [ "$EXPECTED" = "$ACTUAL" ]; then
        tar -xzf "$TMP_GH/gh.tar.gz" -C "$TMP_GH"
        GH_BIN=$(find "$TMP_GH" -type f -name "gh" | head -n 1 || true)
        if [ -n "$GH_BIN" ]; then
          cp "$GH_BIN" "$CACHE_DIR/bin/gh.tmp"
          chmod 0755 "$CACHE_DIR/bin/gh.tmp"
          mv -f "$CACHE_DIR/bin/gh.tmp" "$CACHE_DIR/bin/gh"
          ln -sf "$CACHE_DIR/bin/gh" /usr/local/bin/gh
          [ -e /usr/bin/gh ] || ln -sf "$CACHE_DIR/bin/gh" /usr/bin/gh
          mark_upgraded "gh"
        fi
      fi
    fi
    rm -rf "$TMP_GH"
  fi
) &
PID_GH=$!

# 1c. uv
(
  UV_LATEST_TAG=$(meta_field uv tag)
  UV_CUR=$(uv --version 2>/dev/null || true)
  NEED_UV=0
  if [ ! -x "$CACHE_DIR/bin/uv" ] && ! command -v uv >/dev/null 2>&1; then
    NEED_UV=1
  elif [ "$CHECK_UPDATES" = "1" ] && [ -n "$UV_LATEST_TAG" ]; then
    case "$UV_CUR" in
      *"${UV_LATEST_TAG#v}"*) NEED_UV=0 ;;
      *) NEED_UV=1 ;;
    esac
  fi
  if [ "$NEED_UV" = "1" ]; then
    if curl -LsSf --retry 3 --retry-delay 1 https://astral.sh/uv/install.sh | env UV_UNMANAGED_INSTALL="$CACHE_DIR/bin" sh >/dev/null 2>&1; then
      mark_upgraded "uv"
    fi
  fi
  [ -x "$CACHE_DIR/bin/uv" ] && ln -sf "$CACHE_DIR/bin/uv" /usr/local/bin/uv
) &
PID_UV=$!

# 1d. codebase-memory-mcp
(
  CBM_LATEST_TAG=$(meta_field codebase-memory-mcp tag)
  CBM_CUR=$(/usr/local/bin/codebase-memory-mcp --version 2>/dev/null || true)
  NEED_CBM=0
  if ! /usr/local/bin/codebase-memory-mcp --version >/dev/null 2>&1; then
    NEED_CBM=1
  elif [ "$CHECK_UPDATES" = "1" ] && [ -n "$CBM_LATEST_TAG" ]; then
    case "$CBM_CUR" in
      *"${CBM_LATEST_TAG#v}"*) NEED_CBM=0 ;;
      *) NEED_CBM=1 ;;
    esac
  fi
  if [ "$NEED_CBM" = "1" ] && [ -n "$CBM_LATEST_TAG" ]; then
    TMP_CBM=$(mktemp -d)
    if curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_CBM/checksums.txt" "https://github.com/DeusData/codebase-memory-mcp/releases/download/${CBM_LATEST_TAG}/checksums.txt" && \
       curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_CBM/cbm.tar.gz" "https://github.com/DeusData/codebase-memory-mcp/releases/download/${CBM_LATEST_TAG}/codebase-memory-mcp-linux-amd64-portable.tar.gz"; then
      EXPECTED=$(grep "codebase-memory-mcp-linux-amd64-portable.tar.gz$" "$TMP_CBM/checksums.txt" | awk '{print $1}')
      ACTUAL=$(sha256sum "$TMP_CBM/cbm.tar.gz" | awk '{print $1}')
      if [ -n "$EXPECTED" ] && [ "$EXPECTED" = "$ACTUAL" ]; then
        tar -xzf "$TMP_CBM/cbm.tar.gz" -C "$TMP_CBM"
        BIN=$(find "$TMP_CBM" -maxdepth 2 -type f -name "codebase-memory-mcp*" | head -n 1)
        if [ -n "$BIN" ]; then
          cp "$BIN" /usr/local/bin/codebase-memory-mcp.tmp
          chmod 0755 /usr/local/bin/codebase-memory-mcp.tmp
          mv -f /usr/local/bin/codebase-memory-mcp.tmp /usr/local/bin/codebase-memory-mcp
          /usr/local/bin/codebase-memory-mcp config set ui_enabled false >/dev/null 2>&1 || true
          mark_upgraded "codebase-memory-mcp"
        fi
      fi
    fi
    rm -rf "$TMP_CBM"
  fi
) &
PID_CBM=$!

wait "$PID_JQ" "$PID_GH" "$PID_UV" "$PID_CBM" || true

[ -x "$CACHE_DIR/bin/uv" ] && ln -sf "$CACHE_DIR/bin/uv" /usr/local/bin/uv
UV_BIN=$(command -v uv || echo "$CACHE_DIR/bin/uv")

if command -v gh >/dev/null 2>&1 && [ -n "${GITHUB_PAT:-}" ]; then
  if ! env -u GH_TOKEN -u GITHUB_TOKEN gh auth status >/dev/null 2>&1; then
    env -u GH_TOKEN -u GITHUB_TOKEN gh auth login --with-token < <(printf "%s" "$GITHUB_PAT") >/dev/null 2>&1 || true
  fi
  gh auth setup-git >/dev/null 2>&1 || true
fi

# Hold a lightweight codebase-memory-mcp stdio session open across Phases 1-2 so
# --cbm-daemon-internal never disconnects & restarts mid-indexing.
if [ -x /usr/local/bin/codebase-memory-mcp ]; then
  tail -f /dev/null | /usr/local/bin/codebase-memory-mcp >/dev/null 2>&1 &
  CBM_KEEPALIVE_PID=$!
fi

ARCHON_LATEST_TAG=$(meta_field archon tag)
ARCHON_LATEST_REV=$(meta_field archon revision)
ARCHON_CUR_JSON="$CACHE_DIR/archon/current.json"
ARCHON_CURRENT_REV=""
ARCHON_CURRENT_TAG=""
if [ -f "$ARCHON_CUR_JSON" ]; then
  ARCHON_CURRENT_REV=$(python3 -c "import json; print(json.load(open('$ARCHON_CUR_JSON')).get('revision',''))" 2>/dev/null || true)
  ARCHON_CURRENT_TAG=$(python3 -c "import json; print(json.load(open('$ARCHON_CUR_JSON')).get('tag',''))" 2>/dev/null || true)
fi
if [ "$UPGRADE_FORCE" = "1" ] || [ -z "$ARCHON_CURRENT_REV" ]; then
  TARGET_ARCHON_REV="${ARCHON_LATEST_REV:-$ARCHON_CURRENT_REV}"
  TARGET_ARCHON_TAG="${ARCHON_LATEST_TAG:-$ARCHON_CURRENT_TAG}"
else
  # Owner-gated upgrade rule: never switch active Archon revision during routine rehydrate without explicit approval.
  TARGET_ARCHON_REV="$ARCHON_CURRENT_REV"
  TARGET_ARCHON_TAG="$ARCHON_CURRENT_TAG"
fi

# Prepare Excalidraw-rs + LadybugDB venv IN PARALLEL so LadybugDB starts immediately
(
  if [ ! -d "$RUNTIME_DIR/Excalidraw-rs/.git" ]; then
    rm -rf "$RUNTIME_DIR/Excalidraw-rs.tmp"
    if git clone --depth 50 https://github.com/adamosophy/Excalidraw-rs.git "$RUNTIME_DIR/Excalidraw-rs.tmp" >/dev/null 2>&1; then
      [ -f "$RUNTIME_DIR/Excalidraw-rs/session.md" ] && cp "$RUNTIME_DIR/Excalidraw-rs/session.md" "$RUNTIME_DIR/Excalidraw-rs.tmp/session.md"
      rm -rf "$RUNTIME_DIR/Excalidraw-rs"
      mv "$RUNTIME_DIR/Excalidraw-rs.tmp" "$RUNTIME_DIR/Excalidraw-rs"
    else
      rm -rf "$RUNTIME_DIR/Excalidraw-rs.tmp"
    fi
  fi

  if [ -d "$RUNTIME_DIR/Excalidraw-rs/.git" ]; then
    if [ "${FACTORY_SYSTEMD_MANAGED:-0}" = "1" ] && [ "${APPLET_ROOT:-}" != "$RUNTIME_DIR/Excalidraw-rs" ]; then
      git -C "$RUNTIME_DIR/Excalidraw-rs" config core.fileMode false >/dev/null 2>&1 || true
      git -C "$RUNTIME_DIR/Excalidraw-rs" fetch --depth 25 origin main >/dev/null 2>&1 || true
      git -C "$RUNTIME_DIR/Excalidraw-rs" checkout -- . >/dev/null 2>&1 || true
      git -C "$RUNTIME_DIR/Excalidraw-rs" reset --hard origin/main >/dev/null 2>&1 || true
    elif [ -n "$(git -C "$RUNTIME_DIR/Excalidraw-rs" status --porcelain --untracked-files=no 2>/dev/null || true)" ]; then
      git -C "$RUNTIME_DIR/Excalidraw-rs" checkout -- . >/dev/null 2>&1 || true
    fi
    if [ -f "$APPLET_ROOT/docs/session.md" ]; then
      mkdir -p "$RUNTIME_DIR/Excalidraw-rs/docs"
      cp -f "$APPLET_ROOT/docs/session.md" "$RUNTIME_DIR/Excalidraw-rs/docs/session.md"
    fi
    git -C "$RUNTIME_DIR/Excalidraw-rs" config user.name "adamosophy" || true
    git -C "$RUNTIME_DIR/Excalidraw-rs" config user.email "eurasiansonline@gmail.com" || true
    if [ -n "${TARGET_ARCHON_REV:-}" ]; then
      mkdir -p "$RUNTIME_DIR/Excalidraw-rs/.factory"
      cat > "$RUNTIME_DIR/Excalidraw-rs/.factory/consumer.json" <<JSON
{
  "revision": "$TARGET_ARCHON_REV",
  "source": "$CACHE_DIR/archon/$TARGET_ARCHON_REV",
  "bun": "/usr/local/bin/bun"
}
JSON
    fi
  fi
  ln -sfn "$RUNTIME_DIR/Excalidraw-rs" "$FACTORY_HOME/Excalidraw-rs"
) &
PID_REPO=$!
[ "$LOW_RAM" = "1" ] && { wait "$PID_REPO" || true; }

(
  if [ -x "$UV_BIN" ]; then
    LB_CREATED=0
    if [ ! -x "$CACHE_DIR/ladybug-venv/bin/python" ]; then
      "$UV_BIN" venv "$CACHE_DIR/ladybug-venv" --python python3 >/dev/null 2>&1 || true
      LB_CREATED=1
    fi
    if [ "$LB_CREATED" = "1" ] || [ "$CHECK_UPDATES" = "1" ]; then
      LB_BEFORE=$("$CACHE_DIR/ladybug-venv/bin/python" -c "import importlib.metadata as m; print(m.version('ladybug'), m.version('mcp'), m.version('dbos'), m.version('psycopg'))" 2>/dev/null || true)
      "$UV_BIN" pip install --python "$CACHE_DIR/ladybug-venv/bin/python" --upgrade ladybug mcp starlette uvicorn dbos aiosqlite 'psycopg[binary]' >/dev/null 2>&1 || true
      LB_AFTER=$("$CACHE_DIR/ladybug-venv/bin/python" -c "import importlib.metadata as m; print(m.version('ladybug'), m.version('mcp'), m.version('dbos'), m.version('psycopg'))" 2>/dev/null || true)
      if [ "$LB_BEFORE" != "$LB_AFTER" ]; then
        mark_upgraded "ladybug"
        mark_upgraded "mcp-sdk"
      fi
    fi
  fi
) &
PID_LBVENV=$!

wait "$PID_REPO" "$PID_LBVENV" || true

# Synchronize LadybugDB + index Excalidraw-rs immediately before Phase 2
if [ -x "$CACHE_DIR/ladybug-venv/bin/python" ] && [ -f "$RUNTIME_DIR/bin/sync_ladybug_memory.py" ]; then
  if [ ! -f "$CACHE_DIR/ladybug-memory/excalidraw-rs.lbug" ] || [ -f "$WORK_STATUS_DIR/upgraded.ladybug" ] || [ -f "$WORK_STATUS_DIR/upgraded.mcp-sdk" ]; then
    APPLET_ROOT="$APPLET_ROOT" EXCALIDRAW_RS_ROOT="$RUNTIME_DIR/Excalidraw-rs" LADYBUG_DB_PATH="$CACHE_DIR/ladybug-memory/excalidraw-rs.lbug" \
      "$CACHE_DIR/ladybug-venv/bin/python" "$RUNTIME_DIR/bin/sync_ladybug_memory.py" >/dev/null 2>&1 || true
  fi
fi

if [ -x /usr/local/bin/codebase-memory-mcp ] && [ -d "$RUNTIME_DIR/Excalidraw-rs/.git" ]; then
  if [ -z "$(find "$CBM_CACHE_DIR" -maxdepth 1 -name '*Excalidraw-rs*.db' -size +0c 2>/dev/null || true)" ] || [ -f "$WORK_STATUS_DIR/upgraded.codebase-memory-mcp" ]; then
    HOME="$FACTORY_HOME" XDG_CACHE_HOME="${XDG_CACHE_HOME:-$FACTORY_HOME/.cache}" \
      /usr/local/bin/codebase-memory-mcp cli index_repository --repo_path "$RUNTIME_DIR/Excalidraw-rs" >/dev/null 2>&1 || true
  fi
fi

# ==============================================================================
# PHASE 2: Heavy Downloads & Runtimes All Concurrently
# OpenCode v2.x+, Archon, excalidraw-upstream + AST index, Julia-1-ONNX (12-conn range)
# ==============================================================================

# 2a. OpenCode v2.x+
(
  OC_LATEST_TAG=$(meta_field opencode tag)
  OC_LATEST_VER="${OC_LATEST_TAG#v}"
  OC_ACTUAL=$("$CACHE_DIR/bin/opencode" --version 2>/dev/null || opencode --version 2>/dev/null || true)
  NEED_OC=0
  if [ ! -x "$CACHE_DIR/bin/opencode" ]; then
    NEED_OC=1
  elif [ "$CHECK_UPDATES" = "1" ] && [ -n "$OC_LATEST_VER" ]; then
    case "$OC_LATEST_TAG" in
      v[2-9].*|v[1-9][0-9].*)
        case "$OC_ACTUAL" in
          *"$OC_LATEST_VER"*) NEED_OC=0 ;;
          *) NEED_OC=1 ;;
        esac
        ;;
    esac
  fi
  if [ "$NEED_OC" = "1" ] && [ -n "$OC_LATEST_TAG" ]; then
    TMP_OC=$(mktemp -d)
    if curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_OC/SHA256SUMS" "https://github.com/anomalyco/opencode/releases/download/${OC_LATEST_TAG}/SHA256SUMS" && \
       curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_OC/opencode.tar.gz" "https://github.com/anomalyco/opencode/releases/download/${OC_LATEST_TAG}/opencode-linux-x64.tar.gz"; then
      EXPECTED=$(grep -E "opencode-linux-x64\.tar\.gz$" "$TMP_OC/SHA256SUMS" | awk '{print $1}' | head -n 1)
      ACTUAL=$(sha256sum "$TMP_OC/opencode.tar.gz" | awk '{print $1}')
      if [ -n "$EXPECTED" ] && [ "$ACTUAL" = "$EXPECTED" ]; then
        tar -xzf "$TMP_OC/opencode.tar.gz" -C "$TMP_OC"
        BIN=$(find "$TMP_OC" -maxdepth 2 -type f -name "opencode" | head -n 1)
        if [ -n "$BIN" ]; then
          cp "$BIN" "$CACHE_DIR/bin/opencode.tmp"
          chmod 0755 "$CACHE_DIR/bin/opencode.tmp"
          mv -f "$CACHE_DIR/bin/opencode.tmp" "$CACHE_DIR/bin/opencode"
          mark_upgraded "opencode"
        fi
      fi
    fi
    rm -rf "$TMP_OC"
  fi
  [ -x "$CACHE_DIR/bin/opencode" ] && ln -sf "$CACHE_DIR/bin/opencode" /usr/local/bin/opencode
) &
PID_OC=$!
[ "$LOW_RAM" = "1" ] && { wait "$PID_OC" || true; }

# 2b. Archon Orchestrator + Web UI
(
  if [ -n "$TARGET_ARCHON_REV" ] && [ -n "$TARGET_ARCHON_TAG" ]; then
    ARCHON_DIR="$CACHE_DIR/archon/$TARGET_ARCHON_REV"
    WEB_DIST="$ARCHON_DIR/packages/web/dist"
    ARCHON_OK=1
    if [ ! -d "$ARCHON_DIR/.git" ]; then
      if ! (git clone --filter=blob:none --depth 1 --branch "$TARGET_ARCHON_TAG" https://github.com/coleam00/Archon.git "$ARCHON_DIR" >>"$ARCHON_INSTALL_LOG" 2>&1 || \
            git clone --filter=blob:none https://github.com/coleam00/Archon.git "$ARCHON_DIR" >>"$ARCHON_INSTALL_LOG" 2>&1); then
        ARCHON_OK=0
      else
        git -C "$ARCHON_DIR" checkout "$TARGET_ARCHON_REV" >>"$ARCHON_INSTALL_LOG" 2>&1 || ARCHON_OK=0
      fi
    fi
    if [ "$ARCHON_OK" = "1" ] && [ -d "$ARCHON_DIR" ] && { [ ! -e "$ARCHON_DIR/node_modules/pino-pretty/package.json" ] || [ ! -e "$ARCHON_DIR/node_modules/better-auth/package.json" ] || [ ! -e "$ARCHON_DIR/node_modules/hono/package.json" ] || { [ ! -e "$ARCHON_DIR/node_modules/zod/package.json" ] && [ ! -e "$ARCHON_DIR/packages/provider-contract/node_modules/zod/package.json" ]; }; }; then
      printf "[%s] Installing Archon dependencies for %s (%s)...\n" "$(date -u +%FT%TZ)" "$TARGET_ARCHON_TAG" "$TARGET_ARCHON_REV" >>"$ARCHON_INSTALL_LOG"
      if ! (cd "$ARCHON_DIR" && (/usr/local/bin/bun install --frozen-lockfile >>"$ARCHON_INSTALL_LOG" 2>&1 || /usr/local/bin/bun install >>"$ARCHON_INSTALL_LOG" 2>&1)); then
        printf "[%s] ERROR: Archon bun install failed; refusing to swap current checkout.\n" "$(date -u +%FT%TZ)" >>"$ARCHON_INSTALL_LOG"
        ARCHON_OK=0
      fi
    fi
    if [ "$ARCHON_OK" = "1" ] && [ -d "$ARCHON_DIR" ] && [ ! -f "$WEB_DIST/index.html" ]; then
      TMP_WEB=$(mktemp -d)
      if curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_WEB/checksums.txt" "https://github.com/coleam00/Archon/releases/download/${TARGET_ARCHON_TAG}/checksums.txt" && \
         curl -fsSL --retry 3 --retry-delay 1 -o "$TMP_WEB/archon-web.tar.gz" "https://github.com/coleam00/Archon/releases/download/${TARGET_ARCHON_TAG}/archon-web.tar.gz"; then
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
        else
          printf "[%s] ERROR: Archon web bundle checksum mismatch.\n" "$(date -u +%FT%TZ)" >>"$ARCHON_INSTALL_LOG"
          ARCHON_OK=0
        fi
      else
        printf "[%s] ERROR: Failed downloading Archon web release archive.\n" "$(date -u +%FT%TZ)" >>"$ARCHON_INSTALL_LOG"
        ARCHON_OK=0
      fi
      rm -rf "$TMP_WEB"
    fi
    if [ "$ARCHON_OK" = "1" ] && [ -d "$ARCHON_DIR/.git" ] && [ -f "$WEB_DIST/index.html" ] && [ -e "$ARCHON_DIR/node_modules/pino-pretty/package.json" ] && [ -e "$ARCHON_DIR/node_modules/better-auth/package.json" ] && [ -e "$ARCHON_DIR/node_modules/hono/package.json" ] && { [ -e "$ARCHON_DIR/node_modules/zod/package.json" ] || [ -e "$ARCHON_DIR/packages/provider-contract/node_modules/zod/package.json" ]; }; then
      ln -sfn "$ARCHON_DIR" "$CACHE_DIR/archon/current"
      if [ "$ARCHON_CURRENT_REV" != "$TARGET_ARCHON_REV" ]; then
        mark_upgraded "archon"
      fi
      python3 - <<PY
import datetime, json
payload = {
    "tag": "$TARGET_ARCHON_TAG",
    "revision": "$TARGET_ARCHON_REV",
    "checkoutDir": "$ARCHON_DIR",
    "webDist": "$WEB_DIST",
    "updatedAt": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
}
with open("$ARCHON_CUR_JSON", "w", encoding="utf-8") as f:
    json.dump(payload, f, indent=2)
PY
    fi
  fi
) &
PID_ARCHON=$!
[ "$LOW_RAM" = "1" ] && { wait "$PID_ARCHON" || true; }

# 2c. Upstream Excalidraw shallow checkout + full AST index
(
  if [ ! -d "$CACHE_DIR/excalidraw-upstream/.git" ]; then
    git clone --depth 1 --filter=blob:none https://github.com/excalidraw/excalidraw.git "$CACHE_DIR/excalidraw-upstream" >/dev/null 2>&1 || true
  fi
  [ -d "$CACHE_DIR/excalidraw-upstream" ] && ln -sfn "$CACHE_DIR/excalidraw-upstream" "$FACTORY_HOME/excalidraw-upstream"
  if [ -x /usr/local/bin/codebase-memory-mcp ] && [ -d "$FACTORY_HOME/excalidraw-upstream/.git" ]; then
    if [ -z "$(find "$CBM_CACHE_DIR" -maxdepth 1 -name '*excalidraw-upstream*.db' -size +0c 2>/dev/null || true)" ] || [ -f "$WORK_STATUS_DIR/upgraded.codebase-memory-mcp" ]; then
      HOME="$FACTORY_HOME" XDG_CACHE_HOME="${XDG_CACHE_HOME:-$FACTORY_HOME/.cache}" \
        /usr/local/bin/codebase-memory-mcp cli index_repository --repo_path "$FACTORY_HOME/excalidraw-upstream" >/dev/null 2>&1 || true
    fi
  fi
) &
PID_UPSTREAM=$!
[ "$LOW_RAM" = "1" ] && { wait "$PID_UPSTREAM" || true; }

# 2d. Decision Model Python runtime + parallel HTTP Range downloader for Julia-1-ONNX
(
  DECISION_MODEL_DIR="$CACHE_DIR/decision-model/julia-1-onnx"
  mkdir -p "$DECISION_MODEL_DIR"
  if [ -x "$UV_BIN" ]; then
    DEC_CREATED=0
    if [ ! -x "$CACHE_DIR/decision-venv/bin/python" ]; then
      "$UV_BIN" venv "$CACHE_DIR/decision-venv" --python python3 >/dev/null 2>&1 || true
      DEC_CREATED=1
    fi
    if [ "$DEC_CREATED" = "1" ] || [ "$CHECK_UPDATES" = "1" ]; then
      DEC_BEFORE=$("$CACHE_DIR/decision-venv/bin/python" -c "import importlib.metadata as m; print(m.version('onnxruntime'), m.version('mcp'), m.version('numpy'))" 2>/dev/null || true)
      "$UV_BIN" pip install --python "$CACHE_DIR/decision-venv/bin/python" --upgrade onnxruntime tokenizers numpy mcp starlette uvicorn >/dev/null 2>&1 || true
      DEC_AFTER=$("$CACHE_DIR/decision-venv/bin/python" -c "import importlib.metadata as m; print(m.version('onnxruntime'), m.version('mcp'), m.version('numpy'))" 2>/dev/null || true)
      if [ "$DEC_BEFORE" != "$DEC_AFTER" ]; then
        mark_upgraded "decision-venv"
        mark_upgraded "onnxruntime"
        mark_upgraded "mcp-sdk"
      fi
    fi
  fi

  JULIA_UPSTREAM_SHA=$(meta_field julia-1-onnx sha)
  JULIA_LOCAL_SHA=$(cat "$DECISION_MODEL_DIR/.upstream-sha" 2>/dev/null || true)
  NEED_JULIA=0
  for f in tokenizer.json tokenizer_config.json model.onnx model.onnx.data; do
    [ ! -s "$DECISION_MODEL_DIR/$f" ] && NEED_JULIA=1
  done
  if [ "$CHECK_UPDATES" = "1" ] && [ -n "$JULIA_UPSTREAM_SHA" ] && [ "$JULIA_UPSTREAM_SHA" != "$JULIA_LOCAL_SHA" ]; then
    NEED_JULIA=1
  fi
  if [ "$NEED_JULIA" = "1" ]; then
    if python3 - "$DECISION_MODEL_DIR" <<'PY'
from concurrent.futures import ThreadPoolExecutor
import os, pathlib, sys, time, urllib.request

dest_dir = pathlib.Path(sys.argv[1])
files = ["tokenizer.json", "tokenizer_config.json", "model.onnx", "model.onnx.data"]
base_url = "https://huggingface.co/SupersonicLabs/Julia-1-ONNX/resolve/main"
ua = {"User-Agent": "Excalidraw-rs-Factory/2.0"}
range_workers = max(1, min(16, int(os.environ.get("RANGE_WORKERS", "12"))))

def resolve_head(url):
    req = urllib.request.Request(url, headers=ua, method="HEAD")
    with urllib.request.urlopen(req, timeout=20) as resp:
        final_url = resp.geturl()
        size = int(resp.headers.get("Content-Length") or 0)
        accepts = "bytes" in (resp.headers.get("Accept-Ranges") or "").lower()
        return final_url, size, accepts

def download_range(final_url, tmp_path, start, end):
    for attempt in range(4):
        try:
            req = urllib.request.Request(final_url, headers={**ua, "Range": f"bytes={start}-{end}"})
            with urllib.request.urlopen(req, timeout=45) as resp:
                if resp.status not in (200, 206):
                    raise RuntimeError(f"HTTP {resp.status}")
                offset = start
                with open(tmp_path, "r+b") as fh:
                    fh.seek(offset)
                    while True:
                        buf = resp.read(262144)
                        if not buf:
                            break
                        fh.write(buf)
                        offset += len(buf)
                return
        except Exception:
            if attempt == 3:
                raise
            time.sleep(1.0 * (attempt + 1))

def fetch_file(fname):
    dest = dest_dir / fname
    tmp = dest_dir / f"{fname}.tmp"
    url = f"{base_url}/{fname}"
    final_url, size, accepts = resolve_head(url)
    if size >= 4 * 1024 * 1024 and accepts:
        workers = range_workers
        chunk = (size + workers - 1) // workers
        with open(tmp, "wb") as fh:
            fh.truncate(size)
        ranges = [(i * chunk, min(size - 1, (i + 1) * chunk - 1)) for i in range(workers) if i * chunk < size]
        with ThreadPoolExecutor(max_workers=workers) as ex:
            futs = [ex.submit(download_range, final_url, tmp, s, e) for s, e in ranges]
            for f in futs:
                f.result()
        if tmp.stat().st_size != size:
            raise RuntimeError(f"Incomplete size for {fname}: {tmp.stat().st_size} != {size}")
    else:
        req = urllib.request.Request(final_url, headers=ua)
        with urllib.request.urlopen(req, timeout=60) as resp, open(tmp, "wb") as fh:
            while True:
                buf = resp.read(262144)
                if not buf:
                    break
                fh.write(buf)
    os.replace(tmp, dest)

for fname in files:
    fetch_file(fname)
PY
    then
      if [ -n "$JULIA_UPSTREAM_SHA" ]; then
        printf "%s\n" "$JULIA_UPSTREAM_SHA" > "$DECISION_MODEL_DIR/.upstream-sha"
        mark_upgraded "julia-1-onnx"
      fi
    else
      rm -f "$DECISION_MODEL_DIR"/*.tmp
    fi
  fi
) &
PID_DECISION=$!

wait "$PID_OC" "$PID_ARCHON" "$PID_UPSTREAM" "$PID_DECISION" || true

ARCHON_CUR_PLUGIN=$(readlink -f "$CACHE_DIR/archon/current" 2>/dev/null || true)
[ -d "$ARCHON_CUR_PLUGIN/packages/provider-contract" ] || ARCHON_CUR_PLUGIN=$(find "$CACHE_DIR/archon" -maxdepth 4 -path "*/packages/provider-contract/package.json" 2>/dev/null | head -n 1 | xargs -r dirname | xargs -r dirname | xargs -r dirname || true)
BUN_PLUGIN_BIN=""
if [ -x /usr/local/bin/bun ]; then
  BUN_PLUGIN_BIN="/usr/local/bin/bun"
elif command -v bun >/dev/null 2>&1; then
  BUN_PLUGIN_BIN=$(command -v bun)
fi
if [ -n "$ARCHON_CUR_PLUGIN" ] && [ -f "$SEED_DIR/archon-opencode-plugin/install-plugin.ts" ] && [ -n "$BUN_PLUGIN_BIN" ]; then
  printf "[%s] Installing Archon OpenCode provider plugin from %s into %s...\n" "$(date -u +%FT%TZ)" "$ARCHON_CUR_PLUGIN" "$RUNTIME_DIR/archon-home/plugins" >>"$ARCHON_INSTALL_LOG"
  if "$BUN_PLUGIN_BIN" --no-env-file "$SEED_DIR/archon-opencode-plugin/install-plugin.ts" "$RUNTIME_DIR/archon-home/plugins" "$ARCHON_CUR_PLUGIN" >>"$ARCHON_INSTALL_LOG" 2>&1; then
    printf "[%s] Archon OpenCode provider plugin installed.\n" "$(date -u +%FT%TZ)" >>"$ARCHON_INSTALL_LOG"
  else
    printf "[%s] ERROR: Archon OpenCode provider plugin install failed.\n" "$(date -u +%FT%TZ)" >>"$ARCHON_INSTALL_LOG"
  fi
fi

# ==============================================================================
# PHASE 3: Reconcile Archon Systemd Unit, Record Tool Inventory & Stamp State
# ==============================================================================

ARCHON_UNIT="/etc/systemd/system/exofactory-archon.service"
if [ "${FACTORY_SYSTEMD_MANAGED:-0}" = "1" ] && [ -f "$ARCHON_UNIT" ]; then
  if grep -qE '^Memory(High|Max)=' "$ARCHON_UNIT" 2>/dev/null || ! grep -q 'UnsetEnvironment=.*GITHUB_APP_SLUG' "$ARCHON_UNIT" 2>/dev/null || grep -q 'UnsetEnvironment=.*GITHUB_PAT' "$ARCHON_UNIT" 2>/dev/null; then
    ARCHON_UNIT_PORT="${ARCHON_WEB_PORT:-3090}"
    cat > "$ARCHON_UNIT" <<UNIT
[Unit]
Description=ExoFactory Archon Backend & Web Server (127.0.0.1:$ARCHON_UNIT_PORT)
After=network-online.target exofactory-ladybug.service

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
UnsetEnvironment=GITHUB_APP_ID GITHUB_APP_PRIVATE_KEY GITHUB_APP_PRIVATE_KEY_PATH GITHUB_APP_CLIENT_ID GITHUB_APP_CLIENT_SECRET GITHUB_APP_WEBHOOK_SECRET GITHUB_APP_SLUG GITHUB_APP_INSTALLATION_ID
Environment=PORT=$ARCHON_UNIT_PORT
Environment=ARCHON_HOME=$RUNTIME_DIR/archon-home
WorkingDirectory=$RUNTIME_DIR/Excalidraw-rs
ExecStart=/bin/bash -c 'ARCHON_CUR=\$(readlink -f "$CACHE_DIR/archon/current" 2>/dev/null || true); [ -f "\$ARCHON_CUR/packages/cli/src/cli.ts" ] || ARCHON_CUR=\$(find "$CACHE_DIR/archon" -maxdepth 4 -path "*/packages/cli/src/cli.ts" | head -n 1 | xargs -r dirname | xargs -r dirname | xargs -r dirname); exec /usr/local/bin/bun "\$ARCHON_CUR/packages/cli/src/cli.ts" serve --port $ARCHON_UNIT_PORT'
Restart=always
RestartSec=5
# No OS cgroup memory cap on exofactory-archon.service so crash causes remain directly observable.

[Install]
WantedBy=multi-user.target
UNIT
    systemctl daemon-reload >/dev/null 2>&1 || true
  fi
fi

UPDATER_DEST="/usr/local/sbin/exofactory-update.sh"
if [ "${FACTORY_SYSTEMD_MANAGED:-0}" = "1" ] && [ -f /etc/systemd/system/exofactory-update.service ] && [ -f "$SEED_DIR/exofactory-update.sh" ]; then
  if [ ! -f "$UPDATER_DEST" ] || ! cmp -s "$SEED_DIR/exofactory-update.sh" "$UPDATER_DEST"; then
    cp -f "$SEED_DIR/exofactory-update.sh" "${UPDATER_DEST}.tmp"
    chmod 0750 "${UPDATER_DEST}.tmp"
    mv -f "${UPDATER_DEST}.tmp" "$UPDATER_DEST"
  fi
fi

UPGRADED_COMPONENTS=""
for flag in "$WORK_STATUS_DIR"/upgraded.*; do
  [ -e "$flag" ] || continue
  comp="${flag##*/upgraded.}"
  UPGRADED_COMPONENTS="${UPGRADED_COMPONENTS} ${comp}"
done

if [ -x "$RUNTIME_DIR/bin/record_tool_inventory.py" ]; then
  APPLET_ROOT="$APPLET_ROOT" EXCALIDRAW_RS_ROOT="$RUNTIME_DIR/Excalidraw-rs" FACTORY_CACHE_DIR="$CACHE_DIR" \
    python3 "$RUNTIME_DIR/bin/record_tool_inventory.py" >/dev/null 2>&1 || true
fi

if [ -x "$CACHE_DIR/ladybug-venv/bin/python" ] && [ -f "$RUNTIME_DIR/bin/sync_ladybug_memory.py" ]; then
  if [ ! -f "$CACHE_DIR/ladybug-memory/excalidraw-rs.lbug" ] || [ -n "$UPGRADED_COMPONENTS" ]; then
    APPLET_ROOT="$APPLET_ROOT" EXCALIDRAW_RS_ROOT="$RUNTIME_DIR/Excalidraw-rs" LADYBUG_DB_PATH="$CACHE_DIR/ladybug-memory/excalidraw-rs.lbug" \
      "$CACHE_DIR/ladybug-venv/bin/python" "$RUNTIME_DIR/bin/sync_ladybug_memory.py" >/dev/null 2>&1 || true
  fi
fi

if [ "$DISCOVER_UPDATES" = "1" ] || [ "$CHECK_UPDATES" = "1" ]; then
  printf "%s\n" "$NOW_EPOCH" > "$UPGRADE_STAMP_FILE"
fi
if [ -n "$UPGRADED_COMPONENTS" ]; then
  printf "%s\n" "$UPGRADED_COMPONENTS" > "$UPGRADED_FLAG_FILE"
  rm -f "$QUEUED_UPGRADES_FILE"
fi
