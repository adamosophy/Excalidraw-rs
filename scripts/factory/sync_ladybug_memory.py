#!/usr/bin/env python3
"""Synchronize Excalidraw-rs architecture docs, crates, upstream mappings, and lessons into LadybugDB."""

from __future__ import annotations

import datetime
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

import ladybug as lb

DEFAULT_DB_PATH = Path(
    os.environ.get(
        "LADYBUG_DB_PATH",
        "/root/.factory-cache/ladybug-memory/excalidraw-rs.lbug",
    )
)
APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))
REPO_DIR = Path(
    os.environ.get(
        "EXCALIDRAW_RS_ROOT",
        "/root/.factory-runtime/Excalidraw-rs",
    )
)
REPO_ROOT = REPO_DIR

WORKSPACE_CRATES = [
    ("excalidraw-math", "crates/excalidraw-math", "pure", True, "Phantom-typed 2D geometry, bounding boxes, coordinate spaces"),
    ("excalidraw-model", "crates/excalidraw-model", "pure", True, "Scene elements, typed IDs, undo/redo snapshots, .excalidraw schema"),
    ("excalidraw-rough", "crates/excalidraw-rough", "pure", True, "Deterministic RoughJS-parity procedural geometry seeded by Element.seed"),
    ("excalidraw-engine", "crates/excalidraw-engine", "core", True, "Tool state machine, pointer interaction, spatial hit-testing, bindings"),
    ("excalidraw-sync", "crates/excalidraw-sync", "collab", False, "Loro CRDT + Willow25 delta sync, peer presence, wasm32/relay adapters"),
    ("excalidraw-memory", "crates/excalidraw-memory", "collab", False, "LadybugDB collaborative operational memory, contextual proposals, latecomer orientation"),
    ("excalidraw-pinner", "crates/excalidraw-pinner", "native", True, "Native iroh-willow pinner daemon with embedded LadybugDB (lbug)"),
    ("excalidraw-render", "crates/excalidraw-render", "web", False, "Browser Canvas2D stroke/fill renderer over web-sys"),
    ("excalidraw-io", "crates/excalidraw-io", "web", False, "JSON, SVG, PNG export and IndexedDB/OPFS browser persistence"),
    ("excalidraw-app", "crates/excalidraw-app", "web", False, "Static Leptos CSR WASM application shell, inspector, and keyboard shortcuts"),
]

CRATE_DEPS = [
    ("excalidraw-model", "excalidraw-math"),
    ("excalidraw-rough", "excalidraw-math"),
    ("excalidraw-rough", "excalidraw-model"),
    ("excalidraw-engine", "excalidraw-math"),
    ("excalidraw-engine", "excalidraw-model"),
    ("excalidraw-sync", "excalidraw-model"),
    ("excalidraw-memory", "excalidraw-model"),
    ("excalidraw-memory", "excalidraw-sync"),
    ("excalidraw-pinner", "excalidraw-sync"),
    ("excalidraw-pinner", "excalidraw-memory"),
    ("excalidraw-render", "excalidraw-math"),
    ("excalidraw-render", "excalidraw-model"),
    ("excalidraw-render", "excalidraw-rough"),
    ("excalidraw-io", "excalidraw-model"),
    ("excalidraw-app", "excalidraw-engine"),
    ("excalidraw-app", "excalidraw-render"),
    ("excalidraw-app", "excalidraw-io"),
    ("excalidraw-app", "excalidraw-sync"),
    ("excalidraw-app", "excalidraw-memory"),
]

UPSTREAM_MAPPINGS = [
    ("excalidraw-math", "packages/math", "2D vector, segment, ellipse, and bounding-box geometry"),
    ("excalidraw-model", "packages/element", "Scene element schemas, groups, frames, and scene mutations"),
    ("excalidraw-rough", "packages/excalidraw/renderer/renderElement.ts", "Deterministic RoughJS generator caching and stroke paths"),
    ("excalidraw-engine", "packages/excalidraw/components/App.tsx", "Pointer tool state machines, selection, and arrow binding"),
    ("excalidraw-render", "packages/excalidraw/renderer", "Interactive Canvas2D static and interactive canvas rendering"),
    ("excalidraw-io", "packages/excalidraw/data", "Scene JSON, PNG, and SVG serialization and export"),
]

SEED_LESSONS = [
    (
        "opencode-v2-required",
        "tooling",
        "Auto-upgrade to the latest OpenCode v2.x+ release (anomalyco/opencode tarball with SHA256 verification) and reject v1.x installers.",
        "verified",
    ),
    (
        "opencode-v2-mcp-streamable-http",
        "mcp",
        "OpenCode v2.x+ uses mcp.servers.<name> with disabled:false and Streamable HTTP POST on /mcp; expose both /mcp and /sse.",
        "verified",
    ),
    (
        "codebase-memory-portable-glibc",
        "mcp",
        "Install codebase-memory-mcp-linux-amd64-portable.tar.gz because this Debian host uses glibc 2.36.",
        "verified",
    ),
    (
        "ladybug-fts-before-write",
        "ladybugdb",
        "Run INSTALL fts; LOAD fts; on every connection before writing to any table carrying an FTS index.",
        "verified",
    ),
    (
        "archon-default-assistant-key",
        "archon",
        "Use defaultAssistant: opencode and verified opencode/* or opencode-go/* tier models in Archon config.yaml.",
        "verified",
    ),
    (
        "no-pkill-f-in-container",
        "runtime",
        "Never invoke pkill -f inside the workspace container; manage daemons exclusively via explicit PIDs or ports.",
        "verified",
    ),
]


def ensure_schema(conn: lb.Connection) -> None:
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS Crate(
            name STRING,
            path STRING,
            layer STRING,
            browser_free BOOLEAN,
            responsibility STRING,
            PRIMARY KEY(name)
        )
        """
    )
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS Doc(
            path STRING,
            kind STRING,
            title STRING,
            status STRING,
            content STRING,
            PRIMARY KEY(path)
        )
        """
    )
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS UpstreamPkg(
            path STRING,
            summary STRING,
            PRIMARY KEY(path)
        )
        """
    )
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS Lesson(
            id STRING,
            category STRING,
            summary STRING,
            status STRING,
            created_at STRING,
            PRIMARY KEY(id)
        )
        """
    )
    conn.execute("CREATE REL TABLE IF NOT EXISTS DEPENDS_ON(FROM Crate TO Crate)")
    conn.execute("CREATE REL TABLE IF NOT EXISTS MAPS_FROM(FROM Crate TO UpstreamPkg)")
    conn.execute("CREATE REL TABLE IF NOT EXISTS GOVERNS(FROM Doc TO Crate)")
    conn.execute("CREATE REL TABLE IF NOT EXISTS REFERENCES_DOC(FROM Doc TO Doc)")
    conn.execute("INSTALL fts;")
    conn.execute("LOAD fts;")
    try:
        conn.execute("CALL CREATE_FTS_INDEX('Doc', 'doc_fts', ['title', 'content']);")
    except Exception:
        pass


def collect_docs() -> list[tuple[str, str, str, str]]:
    docs: list[tuple[str, str, str, str]] = []
    candidates: list[tuple[str, str, Path]] = []

    doc_specs = [
        ("MISSION.md", "spec"),
        ("PRD.md", "spec"),
        ("engineering.md", "spec"),
        ("UPSTREAM.md", "spec"),
        ("FACTORY.md", "governance"),
        ("FACTORY_RULES.md", "governance"),
        ("AGENTS.md", "governance"),
        ("README.md", "readme"),
        ("harness/END-TO-END.md", "harness"),
        ("factory/MIGRATION.md", "governance"),
        ("factory/RUNTIME_HOST.md", "governance"),
        ("factory/WORKFLOW_POLICY.md", "governance"),
        ("docs/session.md", "session"),
        ("session.md", "session"),
        ("docs/tool-inventory.md", "inventory"),
        ("docs/guide/user-guide.md", "guide"),
    ]

    for root in (APPLET_ROOT, REPO_DIR):
        if not root.exists():
            continue
        for name, kind in doc_specs:
            p = root / name
            if p.is_file():
                rel = "docs/session.md" if name == "session.md" else name
                candidates.append((rel, kind, p))
        adr_dir = root / "docs" / "adr"
        if adr_dir.is_dir():
            for p in sorted(adr_dir.rglob("*.md")):
                if p.is_file():
                    candidates.append((str(p.relative_to(root)), "adr", p))
        guide_dir = root / "docs" / "guide"
        if guide_dir.is_dir():
            for p in sorted(guide_dir.rglob("*.md")):
                if p.is_file():
                    candidates.append((str(p.relative_to(root)), "guide", p))

    seen: set[str] = set()
    for rel, kind, path in candidates:
        if rel in seen:
            continue
        seen.add(rel)
        text = path.read_text(encoding="utf-8", errors="replace")[:32000]
        title = path.name
        for line in text.splitlines():
            stripped = line.strip()
            if stripped.startswith("#"):
                title = stripped.lstrip("# ").strip() or title
                break
        docs.append((rel, kind, title, text))
    return docs


def sync_connection(conn: lb.Connection) -> dict[str, int]:
    ensure_schema(conn)
    today = datetime.date.today().isoformat()

    for name, rel_path, layer, browser_free, responsibility in WORKSPACE_CRATES:
        conn.execute(
            """
            MERGE (c:Crate {name: $name})
            SET c.path = $path, c.layer = $layer, c.browser_free = $bf, c.responsibility = $resp
            """,
            {"name": name, "path": rel_path, "layer": layer, "bf": browser_free, "resp": responsibility},
        )

    for src, dst in CRATE_DEPS:
        conn.execute(
            "MATCH (a:Crate {name: $s}), (b:Crate {name: $d}) MERGE (a)-[:DEPENDS_ON]->(b)",
            {"s": src, "d": dst},
        )

    for crate_name, up_path, summary in UPSTREAM_MAPPINGS:
        conn.execute(
            "MERGE (u:UpstreamPkg {path: $p}) SET u.summary = $s",
            {"p": up_path, "s": summary},
        )
        conn.execute(
            "MATCH (c:Crate {name: $c}), (u:UpstreamPkg {path: $p}) MERGE (c)-[:MAPS_FROM]->(u)",
            {"c": crate_name, "p": up_path},
        )

    for lesson_id, category, summary, status in SEED_LESSONS:
        conn.execute(
            """
            MERGE (l:Lesson {id: $id})
            SET l.category = $cat, l.summary = $sum, l.status = $st, l.created_at = $dt
            """,
            {"id": lesson_id, "cat": category, "sum": summary, "st": status, "dt": today},
        )

    try:
        conn.execute("CALL DROP_FTS_INDEX('Doc', 'doc_fts');")
    except Exception:
        pass

    docs = collect_docs()
    for path, kind, title, content in docs:
        conn.execute(
            """
            MERGE (d:Doc {path: $path})
            SET d.kind = $kind, d.title = $title, d.status = 'active', d.content = $content
            """,
            {"path": path, "kind": kind, "title": title, "content": content},
        )
        lowered = content.lower()
        for crate_name, _, _, _, _ in WORKSPACE_CRATES:
            if crate_name in lowered:
                conn.execute(
                    "MATCH (d:Doc {path: $d}), (c:Crate {name: $c}) MERGE (d)-[:GOVERNS]->(c)",
                    {"d": path, "c": crate_name},
                )

    try:
        conn.execute("CALL CREATE_FTS_INDEX('Doc', 'doc_fts', ['title', 'content']);")
    except Exception:
        pass

    return {
        "crates": len(WORKSPACE_CRATES),
        "lessons": len(SEED_LESSONS),
        "docs": len(docs),
    }


sync_into_connection = sync_connection


def main() -> None:
    try:
        req = urllib.request.Request("http://127.0.0.1:3177/health", method="GET")
        with urllib.request.urlopen(req, timeout=3) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            if payload.get("ok"):
                print(json.dumps({"delegated": True, **payload}))
                return
    except (urllib.error.URLError, TimeoutError, ValueError):
        pass

    DEFAULT_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = lb.Database(str(DEFAULT_DB_PATH))
    conn = lb.Connection(db)
    counts = sync_connection(conn)
    print(json.dumps({"delegated": False, "db_path": str(DEFAULT_DB_PATH), **counts}))


if __name__ == "__main__":
    main()
