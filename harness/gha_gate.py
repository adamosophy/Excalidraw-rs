#!/usr/bin/env python3
"""Thin dispatcher/watcher that validates GitHub Actions CI runs via gh."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORKFLOW_FILE = "ci.yml"


def run(argv: list[str], timeout: int = 120) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        argv,
        cwd=ROOT,
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=True,
        timeout=timeout,
    )


def head_sha() -> str:
    res = run(["git", "rev-parse", "HEAD"], timeout=30)
    if res.returncode != 0:
        raise RuntimeError(f"git rev-parse HEAD failed: {res.stderr.strip()}")
    return res.stdout.strip()


def find_run_for_commit(sha: str) -> dict | None:
    res = run(
        [
            "gh",
            "run",
            "list",
            "--workflow",
            WORKFLOW_FILE,
            "--commit",
            sha,
            "--limit",
            "5",
            "--json",
            "databaseId,status,conclusion,url,headSha,createdAt",
        ],
        timeout=60,
    )
    if res.returncode != 0:
        raise RuntimeError(f"gh run list failed: {res.stderr.strip()}")
    runs = json.loads(res.stdout or "[]")
    for item in runs:
        if item.get("headSha") == sha:
            return item
    return None


def wait_for_run(sha: str, deadline_s: int = 900) -> dict:
    start = time.monotonic()
    item = find_run_for_commit(sha)
    while item is None:
        if time.monotonic() - start > 90:
            raise RuntimeError(
                f"CI_MISSING_RUN: no GitHub Actions run found for commit {sha}. "
                "Push the branch to origin so ci.yml runs before verification."
            )
        time.sleep(5)
        item = find_run_for_commit(sha)

    run_id = str(item["databaseId"])
    if item.get("status") != "completed":
        remaining = max(60, int(deadline_s - (time.monotonic() - start)))
        watch = run(["gh", "run", "watch", run_id, "--exit-status"], timeout=remaining)
        item = find_run_for_commit(sha) or item
        if watch.returncode != 0 and item.get("conclusion") != "success":
            log = fetch_log(run_id)
            raise RuntimeError(
                f"GitHub Actions run {run_id} failed ({item.get('url', '')}):\n{log[-3000:]}"
            )
    if item.get("conclusion") != "success":
        log = fetch_log(run_id)
        raise RuntimeError(
            f"GitHub Actions run {run_id} concluded with {item.get('conclusion')} ({item.get('url', '')}):\n{log[-3000:]}"
        )
    return item


def fetch_log(run_id: str) -> str:
    res = run(["gh", "run", "view", run_id, "--log"], timeout=120)
    if res.returncode != 0:
        return res.stderr or res.stdout
    return res.stdout


def count_tests(log: str) -> int:
    rust_passed = sum(int(m) for m in re.findall(r"test result: ok\. (\d+) passed;", log))
    pw_passed = sum(int(m) for m in re.findall(r"(\d+)\s+passed\s+\(", log))
    return rust_passed + pw_passed


def main() -> int:
    if len(sys.argv) != 2 or sys.argv[1] not in {"static", "unit"}:
        print("Usage: python harness/gha_gate.py <static|unit>", file=sys.stderr)
        return 2
    mode = sys.argv[1]
    try:
        sha = head_sha()
        item = wait_for_run(sha)
        run_id = str(item["databaseId"])
        log = fetch_log(run_id)
        if mode == "static":
            print(f"GHA_STATIC_OK run_id={run_id} sha={sha} url={item.get('url', '')}")
            return 0
        passed = count_tests(log)
        if passed <= 0:
            print(
                f"GHA_ZERO_TESTS run_id={run_id} sha={sha}: no passing Rust or Playwright tests parsed from CI log",
                file=sys.stderr,
            )
            return 1
        print(f"GHA_UNIT_OK run_id={run_id} sha={sha} TESTS_PASSED={passed}")
        return 0
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
