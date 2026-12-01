#!/usr/bin/env python3
"""Serve the GitHub Actions compiled WASM dist/ bundle with /health and /build-id."""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import mimetypes
import os
import socketserver
import subprocess
import sys
import tempfile
from pathlib import Path

mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")


def ensure_dist(root: Path, sha: str) -> Path:
    local_dist = root / "dist"
    if (local_dist / "index.html").is_file():
        return local_dist
    cache_dir = Path(tempfile.mkdtemp(prefix="excalidraw-dist-"))
    res = subprocess.run(
        [
            "gh",
            "run",
            "list",
            "--workflow",
            "ci.yml",
            "--commit",
            sha,
            "--status",
            "completed",
            "--limit",
            "5",
            "--json",
            "databaseId,conclusion,headSha",
        ],
        cwd=root,
        text=True,
        capture_output=True,
        timeout=60,
    )
    if res.returncode != 0:
        raise RuntimeError(f"Failed to query GitHub Actions runs for {sha}: {res.stderr}")
    runs = [r for r in json.loads(res.stdout or "[]") if r.get("headSha") == sha and r.get("conclusion") == "success"]
    if not runs:
        raise RuntimeError(f"No successful ci.yml run with dist-wasm artifact for commit {sha}")
    run_id = str(runs[0]["databaseId"])
    dl = subprocess.run(
        ["gh", "run", "download", run_id, "--name", "dist-wasm", "--dir", str(cache_dir)],
        cwd=root,
        text=True,
        capture_output=True,
        timeout=180,
    )
    if dl.returncode != 0:
        raise RuntimeError(f"Failed to download dist-wasm from run {run_id}: {dl.stderr}")
    return cache_dir


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, directory: str, build_id: str, **kwargs):
        self._build_id = build_id
        super().__init__(*args, directory=directory, **kwargs)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/health":
            body = b"true\n"
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/build-id":
            body = (self._build_id + "\n").encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8080")))
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    args = parser.parse_args()

    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=args.root, text=True).strip()
    build_id = os.environ.get("FACTORY_RUNTIME_CANDIDATE", "").strip() or sha
    dist_dir = ensure_dist(args.root, sha)

    handler = functools.partial(Handler, directory=str(dist_dir), build_id=build_id)
    with ReusableTCPServer(("127.0.0.1", args.port), handler) as httpd:
        print(f"Serving {dist_dir} on http://127.0.0.1:{args.port} build_id={build_id}", flush=True)
        httpd.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
