#!/usr/bin/env python3
"""Check excalidraw/excalidraw upstream changes against docs/upstream-baseline.json
and file deduplicated upstream-sync GitHub issues for in-scope changes."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASELINE_FILE = ROOT / "docs" / "upstream-baseline.json"

CRATE_HINTS = [
    ("packages/math/", "crates/excalidraw-math"),
    ("packages/fractional-indexing/", "crates/excalidraw-model"),
    ("packages/element/", "crates/excalidraw-model, crates/excalidraw-rough, crates/excalidraw-engine"),
    ("packages/laser-pointer/", "crates/excalidraw-engine, crates/excalidraw-render"),
    ("packages/common/", "crates/excalidraw-model, crates/excalidraw-io"),
    ("packages/utils/", "crates/excalidraw-io"),
    ("packages/excalidraw/", "crates/excalidraw-render, crates/excalidraw-io, crates/excalidraw-app"),
    ("excalidraw-app/collab/", "crates/excalidraw-sync, crates/excalidraw-app"),
    ("excalidraw-app/", "crates/excalidraw-app"),
    ("dev-docs/docs/", "PRD.md / architectural reference"),
]

OUT_OF_SCOPE_KEYWORDS = (
    "firebase",
    "socket.io",
    "excalidraw+",
    "plus/",
    "text-to-diagram",
    "mermaid-to-excalidraw",
    "ai ",
    "llm",
    "crowdin",
    "translation",
)


def gh_api_json(path: str) -> dict:
    url = f"https://api.github.com/{path.lstrip('/')}"
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "Excalidraw-rs-upstream-watch",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or os.environ.get("GITHUB_PAT")
    if token:
        headers["Authorization"] = f"Bearer {token.strip()}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def map_crates(files: list[str]) -> list[str]:
    found: list[str] = []
    for f in files:
        for prefix, crate in CRATE_HINTS:
            if f.startswith(prefix) and crate not in found:
                found.append(crate)
    return found or ["crates/excalidraw-app"]


def is_ignored(filename: str, ignored_prefixes: list[str]) -> bool:
    return any(filename.startswith(p) for p in ignored_prefixes) or filename.endswith(".locales.json")


def existing_issue_for_sha(sha: str) -> dict | None:
    marker = f"<!-- upstream-sync-head: {sha} -->"
    res = subprocess.run(
        [
            "gh",
            "issue",
            "list",
            "--state",
            "all",
            "--search",
            f'"{marker}" in:body',
            "--limit",
            "5",
            "--json",
            "number,url,state,title",
        ],
        cwd=ROOT,
        text=True,
        capture_output=True,
        timeout=60,
    )
    if res.returncode != 0:
        return None
    items = json.loads(res.stdout or "[]")
    return items[0] if items else None


def ensure_label(name: str, color: str, description: str) -> None:
    subprocess.run(
        ["gh", "label", "create", name, "--color", color, "--description", description],
        cwd=ROOT,
        text=True,
        capture_output=True,
        timeout=30,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="Report comparison without creating GitHub issues")
    args = parser.parse_args()

    baseline = json.loads(BASELINE_FILE.read_text(encoding="utf-8"))
    repo = baseline["upstream_repo"]
    branch = baseline["upstream_branch"]
    tracked_sha = baseline["tracked_sha"]
    watched_paths = baseline.get("watched_paths", [])
    ignored_prefixes = baseline.get("ignored_path_prefixes", [])

    try:
        head_info = gh_api_json(f"repos/{repo}/commits/{branch}")
    except urllib.error.HTTPError as err:
        print(f"Failed to query upstream {repo}@{branch}: {err}", file=sys.stderr)
        return 1

    latest_sha = head_info["sha"]
    latest_date = head_info.get("commit", {}).get("committer", {}).get("date", "")
    latest_msg = (head_info.get("commit", {}).get("message", "") or "").splitlines()[0]

    if latest_sha == tracked_sha:
        print(json.dumps({
            "up_to_date": True,
            "tracked_sha": tracked_sha,
            "latest_sha": latest_sha,
            "latest_subject": latest_msg,
        }, indent=2))
        return 0

    compare = gh_api_json(f"repos/{repo}/compare/{tracked_sha}...{latest_sha}")
    commits = compare.get("commits", [])
    files = [f.get("filename", "") for f in compare.get("files", [])]

    relevant_files = [
        f for f in files
        if any(f.startswith(w) for w in watched_paths) and not is_ignored(f, ignored_prefixes)
    ]

    in_scope_commits = []
    skipped_commits = []
    for c in commits:
        sha_short = c.get("sha", "")[:8]
        subj = (c.get("commit", {}).get("message", "") or "").splitlines()[0]
        lowered = subj.lower()
        if any(kw in lowered for kw in OUT_OF_SCOPE_KEYWORDS):
            skipped_commits.append(f"- `{sha_short}` {subj}")
        else:
            in_scope_commits.append(f"- `{sha_short}` {subj}")

    target_crates = map_crates(relevant_files)
    result = {
        "up_to_date": False,
        "tracked_sha": tracked_sha,
        "latest_sha": latest_sha,
        "latest_date": latest_date,
        "ahead_by": compare.get("ahead_by", len(commits)),
        "relevant_file_count": len(relevant_files),
        "in_scope_commits": len(in_scope_commits),
        "skipped_commits": len(skipped_commits),
        "target_crates": target_crates,
    }

    if not relevant_files and not in_scope_commits:
        print(json.dumps({**result, "action": "no-in-scope-changes"}, indent=2))
        return 0

    existing = existing_issue_for_sha(latest_sha)
    if existing:
        print(json.dumps({**result, "action": "already-filed", "issue": existing}, indent=2))
        return 0

    if args.dry_run:
        print(json.dumps({**result, "action": "dry-run-would-file"}, indent=2))
        return 0

    ensure_label("upstream-sync", "0e8a16", "Synchronize upstream excalidraw behavior idiomatically into Rust")

    short_from = tracked_sha[:8]
    short_to = latest_sha[:8]
    file_preview = "\n".join(f"- `{f}`" for f in relevant_files[:40])
    if len(relevant_files) > 40:
        file_preview += f"\n- ... and {len(relevant_files) - 40} more files"

    commits_block = "\n".join(in_scope_commits[:30]) or "- (see changed files below)"
    skipped_block = "\n".join(skipped_commits[:15]) or "- None filtered"
    crates_block = "\n".join(f"- `{c}`" for c in target_crates)

    body = f"""<!-- upstream-sync-head: {latest_sha} -->
Area: upstream-sync

## Upstream Range
- Repository: `https://github.com/{repo}` (`{branch}`)
- Tracked baseline: `{tracked_sha}`
- New upstream HEAD: `{latest_sha}` ({latest_date})
- Ahead by: {result['ahead_by']} commit(s)

## Architectural Mandate (`UPSTREAM.md` & `MISSION.md`)
Re-engineer relevant behavioral, geometric, schema, or UX improvements idiomatically in Rust/Leptos.
- **Do NOT** port TypeScript/React syntax literally or wrap JS/RoughJS packages.
- Translate collaboration UX updates onto our P2P stack (`Loro` + `Willow25` + `Iroh` + `LadybugDB`), and skip Firebase/Socket.io SaaS plumbing, accounts, billing, or AI generator changes per `MISSION.md`.
- Refer to upstream commits via GitHub or `/root/excalidraw-upstream` (pulling latest `{branch}` if stale).

## Target Rust Crates
{crates_block}

## Candidate Upstream Commits
{commits_block}

## Filtered Out-of-Scope Commits (Do Not Port)
{skipped_block}

## Changed Upstream Files (Relevant Subset)
{file_preview}

## Acceptance Criteria
1. Audit the upstream commits above against `MISSION.md` and `PRD.md`; implement all in-scope improvements idiomatically in the target Rust crates with unit/property and Playwright E2E coverage.
2. Update `docs/upstream-baseline.json` (`tracked_sha`, `tracked_date`, `tracked_subject`) to `{latest_sha}` in the delivering PR.
3. Verify `python harness/ci.py` passes cleanly (`cargo fmt`, `cargo clippy`, `cargo test`, `trunk build`, Playwright).
"""

    title = f"[upstream-sync] excalidraw {short_from}..{short_to} ({len(relevant_files)} files)"
    create = subprocess.run(
        ["gh", "issue", "create", "--title", title, "--body", body, "--label", "upstream-sync"],
        cwd=ROOT,
        text=True,
        capture_output=True,
        timeout=60,
    )
    if create.returncode != 0:
        print(f"gh issue create failed: {create.stderr}", file=sys.stderr)
        return 1

    print(json.dumps({**result, "action": "filed", "issue_url": create.stdout.strip()}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
