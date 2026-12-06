#!/usr/bin/env python3
"""Inspect active Factory tools, detect version upgrades, and maintain append-only tool history in docs/."""
from __future__ import annotations

import datetime
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))
REPO_DIR = Path(os.environ.get("EXCALIDRAW_RS_ROOT", "/root/.factory-runtime/Excalidraw-rs"))
CACHE_DIR = Path(os.environ.get("FACTORY_CACHE_DIR", "/root/.factory-cache"))

JSON_REL = Path("docs/tool-inventory.json")
MD_REL = Path("docs/tool-inventory.md")


def _iso_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _run_cmd(argv: list[str], timeout: int = 5) -> str:
    try:
        res = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False)
        return (res.stdout or res.stderr or "").strip()
    except Exception:
        return ""


def _mtime_iso(path: Path) -> str | None:
    try:
        real = path.resolve()
        if real.exists():
            ts = real.stat().st_mtime
            return datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    except Exception:
        pass
    return None


def _venv_versions(py_path: Path, pkgs: list[str]) -> dict[str, str]:
    if not py_path.exists():
        return {}
    code = (
        "import importlib.metadata as m, json, sys\n"
        "out = {}\n"
        "for p in sys.argv[1:]:\n"
        "    try:\n"
        "        out[p] = m.version(p)\n"
        "    except Exception:\n"
        "        pass\n"
        "print(json.dumps(out))\n"
    )
    raw = _run_cmd([str(py_path), "-c", code, *pkgs], timeout=6)
    try:
        data = json.loads(raw) if raw else {}
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _read_existing_inventory() -> dict[str, Any]:
    candidates = [CACHE_DIR / "tool-inventory.json", APPLET_ROOT / JSON_REL, REPO_DIR / JSON_REL]
    best: dict[str, Any] = {"schemaVersion": 1, "policy": "unpinned-auto-upgrade", "tools": {}, "history": []}
    for path in candidates:
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and len(data.get("history", [])) >= len(best.get("history", [])):
                best = data
        except Exception:
            pass
    best.setdefault("schemaVersion", 1)
    best["policy"] = "unpinned-auto-upgrade"
    best.setdefault("tools", {})
    best.setdefault("history", [])
    return best


def _read_tool_meta() -> dict[str, Any]:
    meta_path = CACHE_DIR / "tool-meta.json"
    if not meta_path.is_file():
        return {}
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def probe_current_tools() -> list[dict[str, Any]]:
    meta = _read_tool_meta()
    archon_cur: dict[str, Any] = {}
    archon_json = CACHE_DIR / "archon/current.json"
    if archon_json.is_file():
        try:
            archon_cur = json.loads(archon_json.read_text(encoding="utf-8"))
        except Exception:
            archon_cur = {}

    oc_bin = Path(shutil.which("opencode") or "/usr/local/bin/opencode")
    oc_raw = _run_cmd([str(oc_bin), "--version"]) if oc_bin.exists() else ""
    oc_ver = oc_raw.splitlines()[0].strip() if oc_raw else "not-installed"
    if oc_ver and not oc_ver.startswith("v") and re.match(r"^\d+\.\d+", oc_ver):
        oc_ver = f"v{oc_ver}"

    cbm_bin = Path(shutil.which("codebase-memory-mcp") or "/usr/local/bin/codebase-memory-mcp")
    cbm_raw = _run_cmd([str(cbm_bin), "--version"]) if cbm_bin.exists() else ""
    cbm_ver_m = re.search(r"(\d+\.\d+\.\d+[^\s]*)", cbm_raw)
    cbm_ver = f"v{cbm_ver_m.group(1)}" if cbm_ver_m else (cbm_raw or "not-installed")

    gh_bin = Path(shutil.which("gh") or "/usr/local/bin/gh")
    gh_raw = _run_cmd([str(gh_bin), "--version"]) if gh_bin.exists() else ""
    gh_m = re.search(r"version\s+([0-9]+\.[0-9]+\.[0-9]+)", gh_raw)
    gh_ver = f"v{gh_m.group(1)}" if gh_m else (gh_raw.splitlines()[0] if gh_raw else "not-installed")

    jq_bin = Path(shutil.which("jq") or "/usr/local/bin/jq")
    jq_raw = _run_cmd([str(jq_bin), "--version"]) if jq_bin.exists() else ""
    jq_ver = jq_raw.replace("jq-", "v") if jq_raw.startswith("jq-") else (jq_raw or "not-installed")

    uv_bin = Path(shutil.which("uv") or "/usr/local/bin/uv")
    uv_raw = _run_cmd([str(uv_bin), "--version"]) if uv_bin.exists() else ""
    uv_m = re.search(r"([0-9]+\.[0-9]+\.[0-9]+)", uv_raw)
    uv_ver = f"v{uv_m.group(1)}" if uv_m else (uv_raw or "not-installed")

    lb_pkgs = _venv_versions(CACHE_DIR / "ladybug-venv/bin/python", ["ladybug", "mcp", "starlette", "uvicorn"])
    dec_pkgs = _venv_versions(
        CACHE_DIR / "decision-venv/bin/python",
        ["onnxruntime", "tokenizers", "numpy", "mcp", "starlette", "uvicorn"],
    )

    julia_dir = CACHE_DIR / "decision-model/julia-1-onnx"
    julia_sha_file = julia_dir / ".upstream-sha"
    julia_sha = julia_sha_file.read_text(encoding="utf-8").strip() if julia_sha_file.is_file() else ""
    julia_ver = f"sha:{julia_sha[:12]}" if julia_sha else ("installed" if (julia_dir / "model.onnx").is_file() else "pending")

    archon_tag = str(archon_cur.get("tag") or "not-installed")
    archon_rev = str(archon_cur.get("revision") or "")
    archon_ver = f"{archon_tag} ({archon_rev[:7]})" if archon_rev else archon_tag

    mcp_sdk_ver = dec_pkgs.get("mcp") or lb_pkgs.get("mcp") or "not-installed"
    if mcp_sdk_ver != "not-installed" and not mcp_sdk_ver.startswith("v"):
        mcp_sdk_ver = f"v{mcp_sdk_ver}"

    lb_ver = lb_pkgs.get("ladybug") or "not-installed"
    if lb_ver != "not-installed" and not lb_ver.startswith("v"):
        lb_ver = f"v{lb_ver}"

    ort_ver = dec_pkgs.get("onnxruntime") or "not-installed"
    if ort_ver != "not-installed" and not ort_ver.startswith("v"):
        ort_ver = f"v{ort_ver}"

    tok_ver = dec_pkgs.get("tokenizers") or "not-installed"
    if tok_ver != "not-installed" and not tok_ver.startswith("v"):
        tok_ver = f"v{tok_ver}"

    np_ver = dec_pkgs.get("numpy") or "not-installed"
    if np_ver != "not-installed" and not np_ver.startswith("v"):
        np_ver = f"v{np_ver}"

    rows = [
        {
            "id": "archon",
            "name": "Archon Orchestrator",
            "upstream": "github:coleam00/Archon",
            "role": "SDLC workflow engine, Web Console & scheduler",
            "version": archon_ver,
            "rawTag": archon_tag,
            "revision": archon_rev,
            "updatedAt": archon_cur.get("updatedAt") or meta.get("archon", {}).get("updatedAt") or _iso_now(),
            "releaseUrl": f"https://github.com/coleam00/Archon/releases/tag/{archon_tag}" if archon_tag != "not-installed" else "https://github.com/coleam00/Archon/releases",
        },
        {
            "id": "opencode",
            "name": "OpenCode CLI",
            "upstream": "github:anomalyco/opencode",
            "role": "Free coding model runner & MCP host (v2.x+)",
            "version": oc_ver,
            "rawTag": oc_ver,
            "revision": "",
            "updatedAt": meta.get("opencode", {}).get("updatedAt") or _mtime_iso(oc_bin) or _iso_now(),
            "releaseUrl": f"https://github.com/anomalyco/opencode/releases/tag/{oc_ver}" if oc_ver.startswith("v") else "https://github.com/anomalyco/opencode/releases",
        },
        {
            "id": "codebase-memory-mcp",
            "name": "Codebase Memory MCP",
            "upstream": "github:DeusData/codebase-memory-mcp",
            "role": "Structural AST & Markdown heading MCP index",
            "version": cbm_ver,
            "rawTag": cbm_ver,
            "revision": "",
            "updatedAt": meta.get("codebase-memory-mcp", {}).get("updatedAt") or _mtime_iso(cbm_bin) or _iso_now(),
            "releaseUrl": f"https://github.com/DeusData/codebase-memory-mcp/releases/tag/{cbm_ver}" if cbm_ver.startswith("v") else "https://github.com/DeusData/codebase-memory-mcp/releases",
        },
        {
            "id": "ladybug",
            "name": "LadybugDB (Python SDK)",
            "upstream": "pypi:ladybug",
            "role": "Embedded property graph + BM25 operational memory",
            "version": lb_ver,
            "rawTag": lb_pkgs.get("ladybug") or "",
            "revision": "",
            "updatedAt": meta.get("ladybug", {}).get("updatedAt") or _iso_now(),
            "releaseUrl": "https://pypi.org/project/ladybug/#history",
        },
        {
            "id": "mcp-sdk",
            "name": "Python MCP SDK",
            "upstream": "pypi:mcp",
            "role": "Streamable HTTP & SSE server transport for LadybugDB + Julia-1",
            "version": mcp_sdk_ver,
            "rawTag": dec_pkgs.get("mcp") or lb_pkgs.get("mcp") or "",
            "revision": "",
            "updatedAt": meta.get("mcp-sdk", {}).get("updatedAt") or _iso_now(),
            "releaseUrl": "https://pypi.org/project/mcp/#history",
        },
        {
            "id": "julia-1-onnx",
            "name": "Julia-1 ONNX Decision Model",
            "upstream": "huggingface:SupersonicLabs/Julia-1-ONNX",
            "role": "Local System-1 calibrated classifier (D: tier)",
            "version": julia_ver,
            "rawTag": meta.get("julia-1-onnx", {}).get("lastModified") or "",
            "revision": julia_sha,
            "updatedAt": meta.get("julia-1-onnx", {}).get("updatedAt") or _mtime_iso(julia_dir / "model.onnx") or _iso_now(),
            "releaseUrl": "https://huggingface.co/SupersonicLabs/Julia-1-ONNX/commits/main",
        },
        {
            "id": "onnxruntime",
            "name": "ONNX Runtime",
            "upstream": "pypi:onnxruntime",
            "role": "CPU inference runtime for Julia-1 decision model",
            "version": ort_ver,
            "rawTag": dec_pkgs.get("onnxruntime") or "",
            "revision": "",
            "updatedAt": meta.get("onnxruntime", {}).get("updatedAt") or _iso_now(),
            "releaseUrl": "https://pypi.org/project/onnxruntime/#history",
        },
        {
            "id": "gh",
            "name": "GitHub CLI (gh)",
            "upstream": "github:cli/cli",
            "role": "Repository sync, PRs, Actions & Pages API automation",
            "version": gh_ver,
            "rawTag": gh_ver,
            "revision": "",
            "updatedAt": meta.get("gh", {}).get("updatedAt") or _mtime_iso(gh_bin) or _iso_now(),
            "releaseUrl": f"https://github.com/cli/cli/releases/tag/{gh_ver}" if gh_ver.startswith("v") else "https://github.com/cli/cli/releases",
        },
        {
            "id": "jq",
            "name": "jq JSON Processor",
            "upstream": "github:jqlang/jq",
            "role": "Structured JSON inspection in factory automation",
            "version": jq_ver,
            "rawTag": jq_raw,
            "revision": "",
            "updatedAt": meta.get("jq", {}).get("updatedAt") or _mtime_iso(jq_bin) or _iso_now(),
            "releaseUrl": "https://github.com/jqlang/jq/releases",
        },
        {
            "id": "uv",
            "name": "uv Package Manager",
            "upstream": "github:astral-sh/uv",
            "role": "Fast unpinned Python venv provisioning & upgrades",
            "version": uv_ver,
            "rawTag": uv_ver,
            "revision": "",
            "updatedAt": meta.get("uv", {}).get("updatedAt") or _mtime_iso(uv_bin) or _iso_now(),
            "releaseUrl": f"https://github.com/astral-sh/uv/releases/tag/{uv_ver.lstrip('v')}" if uv_ver.startswith("v") else "https://github.com/astral-sh/uv/releases",
        },
    ]
    return rows


def render_markdown(inv: dict[str, Any]) -> str:
    tools = list(inv.get("tools", {}).values())
    history = list(inv.get("history", []))
    lines = [
        "# Factory Tech Stack Inventory & Upgrade History",
        "",
        "All Mission Control facilitator tools run **unpinned** on an automatic-upgrade policy so the Software Factory always adopts compatible upstream improvements, capabilities, and protocol expectations across resets and scheduled checks.",
        "",
        f"- **Policy:** `{inv.get('policy', 'unpinned-auto-upgrade')}`",
        f"- **Last Checked:** `{inv.get('lastCheckedAt', '')}`",
        f"- **Tracked Tools:** `{len(tools)}`",
        "",
        "## Active Unpinned Tool Inventory",
        "",
        "| Tool | Active Version | Upstream Source | Role | Last Updated (UTC) |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ]
    for t in tools:
        url = t.get("releaseUrl") or ""
        ver = f"[{t['version']}]({url})" if url else t["version"]
        lines.append(
            f"| {t['name']} | {ver} | `{t['upstream']}` | {t['role']} | `{(t.get('updatedAt') or '')[:19]}Z` |"
        )
    lines.extend([
        "",
        "## Historical Upgrade Log (Append-Only)",
        "",
        "| Timestamp (UTC) | Tool | Change | Trigger / Notes |",
        "| :--- | :--- | :--- | :--- |",
    ])
    for ev in history:
        prev_v = ev.get("fromVersion") or "initial"
        new_v = ev.get("toVersion") or "unknown"
        url = ev.get("releaseUrl") or ""
        change = f"`{prev_v}` -> `{new_v}`"
        if url:
            change = f"[{prev_v} -> {new_v}]({url})"
        lines.append(
            f"| `{(ev.get('timestamp') or '')[:19]}Z` | {ev.get('toolName') or ev.get('toolId')} | {change} | {ev.get('reason', 'auto-upgrade')} |"
        )
    lines.append("")
    return "\n".join(lines)


def main() -> None:
    inv = _read_existing_inventory()
    prev_tools: dict[str, Any] = inv.get("tools", {})
    history: list[dict[str, Any]] = list(inv.get("history", []))
    now = _iso_now()
    probed = probe_current_tools()

    next_tools: dict[str, Any] = {}
    for row in probed:
        tid = row["id"]
        prev = prev_tools.get(tid)
        prev_ver = prev.get("version") if isinstance(prev, dict) else None
        cur_ver = row["version"]
        if cur_ver and cur_ver not in ("not-installed", "pending"):
            if prev_ver != cur_ver:
                reason = (
                    "Automatic upstream upgrade (unpinned policy)"
                    if prev_ver and prev_ver not in ("not-installed", "pending")
                    else "Baseline unpinned inventory recorded"
                )
                entry = {
                    "timestamp": now,
                    "toolId": tid,
                    "toolName": row["name"],
                    "fromVersion": prev_ver or "baseline",
                    "toVersion": cur_ver,
                    "upstream": row["upstream"],
                    "reason": reason,
                    "releaseUrl": row["releaseUrl"],
                }
                # Avoid duplicate adjacent entry
                if not (history and history[0].get("toolId") == tid and history[0].get("toVersion") == cur_ver):
                    history.insert(0, entry)
        next_tools[tid] = row

    inv["lastCheckedAt"] = now
    inv["tools"] = next_tools
    inv["history"] = history

    json_text = json.dumps(inv, indent=2) + "\n"
    md_text = render_markdown(inv)

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    (CACHE_DIR / "tool-inventory.json").write_text(json_text, encoding="utf-8")
    (CACHE_DIR / "tool-inventory.md").write_text(md_text, encoding="utf-8")

    targets: list[Path] = []
    if os.environ.get("FACTORY_GATEWAY_MODE") != "1":
        targets.append(APPLET_ROOT)
    if (REPO_DIR / ".git").exists():
        targets.append(REPO_DIR)

    for root in targets:
        (root / JSON_REL).parent.mkdir(parents=True, exist_ok=True)
        (root / JSON_REL).write_text(json_text, encoding="utf-8")
        (root / MD_REL).write_text(md_text, encoding="utf-8")

    print(json.dumps({"ok": True, "tools": len(next_tools), "history": len(history), "lastCheckedAt": now}))


if __name__ == "__main__":
    main()
