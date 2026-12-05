#!/usr/bin/env python3
"""Supervised LadybugDB MCP SSE server for Excalidraw-rs operational project memory."""
from __future__ import annotations

import argparse
from collections import deque
import contextlib
import datetime
import json
import logging
import os
import sys
import threading
import time
from pathlib import Path

import ladybug as lb
import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.sse import SseServerTransport
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse, Response
from starlette.routing import Mount, Route
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sync_ladybug_memory as sync_mod

CACHE_DIR = Path(os.environ.get("FACTORY_CACHE_DIR", "/root/.factory-cache"))
DB_PATH = Path(os.environ.get("LADYBUG_DB_PATH", str(CACHE_DIR / "ladybug-memory/excalidraw-rs.lbug")))
DB_DIR = DB_PATH.parent
PID_FILE = Path(os.environ.get("LADYBUG_PID_FILE", "/tmp/ladybug-mcp.pid"))
WATCH_INTERVAL_SEC = max(2.0, float(os.environ.get("LADYBUG_WATCH_INTERVAL_SEC", "15" if os.environ.get("FACTORY_LOW_RAM") == "1" else "4")))

logging.basicConfig(level=logging.INFO, format="[ladybug] %(levelname)s - %(message)s")
logger = logging.getLogger("ladybug_memory_mcp")

_db_lock = threading.RLock()
_db: lb.Database | None = None
_conn: lb.Connection | None = None
_activity_lock = threading.Lock()
_activity_log: deque[dict] = deque(maxlen=40)
_active_op: dict | None = None
_op_seq = 0


def _iso_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def _begin_op(op: str, target: str) -> tuple[int, float]:
    global _active_op, _op_seq
    with _activity_lock:
        _op_seq += 1
        seq = _op_seq
        _active_op = {"id": seq, "op": op, "target": target, "startedAt": _iso_now()}
    return seq, time.monotonic()


def _end_op(seq: int, op: str, target: str, t0: float, status: str = "ok", detail: str = "") -> None:
    global _active_op
    dur_ms = int(round((time.monotonic() - t0) * 1000))
    entry = {
        "id": f"ladybug-{seq}",
        "server": "ladybug-memory",
        "ts": _iso_now(),
        "op": op,
        "target": target,
        "status": status,
        "durationMs": dur_ms,
        "detail": detail,
    }
    with _activity_lock:
        if _active_op and _active_op.get("id") == seq:
            _active_op = None
        _activity_log.appendleft(entry)


class _NoopResponse(Response):
    """Returned after SseServerTransport has already handled the ASGI response lifecycle."""

    async def __call__(self, scope, receive, send) -> None:
        return None


def _get_conn() -> lb.Connection:
    global _db, _conn
    with _db_lock:
        if _conn is None:
            DB_DIR.mkdir(parents=True, exist_ok=True)
            _db = lb.Database(str(DB_PATH))
            _conn = lb.Connection(_db)
            sync_mod.ensure_schema(_conn)
            seq, t0 = _begin_op("sync_memory", "startup index")
            try:
                stats = sync_mod.sync_connection(_conn)
                _end_op(seq, "sync_memory", "startup index", t0, "ok", f"{stats['docs']} docs, {stats['crates']} crates")
                logger.info("Startup sync complete: %s", stats)
            except Exception as exc:
                _end_op(seq, "sync_memory", "startup index", t0, "error", str(exc))
                raise
        return _conn


def _rows_to_dicts(res) -> list[dict]:
    cols = res.get_column_names()
    out = []
    while res.has_next():
        vals = res.get_next()
        out.append({c: v for c, v in zip(cols, vals)})
    return out


def _get_health_payload() -> dict:
    with _db_lock:
        conn = _get_conn()
        counts = {}
        for label, key in [("Doc", "docs"), ("Crate", "crates"), ("UpstreamPkg", "upstream_packages"), ("Lesson", "lessons")]:
            r = conn.execute(f"MATCH (n:{label}) RETURN count(n)")
            counts[key] = r.get_next()[0] if r.has_next() else 0
        return {"ok": True, "db_path": str(DB_PATH), **counts}


def _get_graph_payload() -> dict:
    with _db_lock:
        conn = _get_conn()
        crates = _rows_to_dicts(
            conn.execute(
                "MATCH (c:Crate) RETURN c.name AS name, c.path AS path, c.layer AS layer, c.browser_free AS browserFree, c.responsibility AS responsibility ORDER BY c.layer, c.name"
            )
        )
        depends_on = _rows_to_dicts(
            conn.execute("MATCH (a:Crate)-[:DEPENDS_ON]->(b:Crate) RETURN a.name AS from, b.name AS to")
        )
        maps_from = _rows_to_dicts(
            conn.execute(
                "MATCH (c:Crate)-[:MAPS_FROM]->(u:UpstreamPkg) RETURN c.name AS crate, u.path AS upstream, u.summary AS summary"
            )
        )
        governs = _rows_to_dicts(
            conn.execute(
                "MATCH (d:Doc)-[:GOVERNS]->(c:Crate) RETURN d.path AS doc, d.title AS title, d.kind AS kind, c.name AS crate"
            )
        )
        docs = _rows_to_dicts(
            conn.execute(
                "MATCH (d:Doc) RETURN d.path AS path, d.kind AS kind, d.title AS title, d.status AS status, left(d.content, 240) AS excerpt ORDER BY d.kind, d.path"
            )
        )
        lessons = _rows_to_dicts(
            conn.execute(
                "MATCH (l:Lesson) RETURN l.id AS id, l.category AS category, l.summary AS summary, l.status AS status, l.created_at AS createdAt ORDER BY l.created_at DESC, l.id"
            )
        )
        return {
            "ok": True,
            "crates": crates,
            "dependsOn": depends_on,
            "mapsFrom": maps_from,
            "governs": governs,
            "docs": docs,
            "lessons": lessons,
        }


def _tool_definitions() -> list[types.Tool]:
    return [
        types.Tool(
            name="query",
            description="Execute a Cypher query against the Excalidraw-rs LadybugDB graph.",
            inputSchema={
                "type": "object",
                "properties": {"cypher": {"type": "string", "description": "Cypher statement to execute"}},
                "required": ["cypher"],
            },
        ),
        types.Tool(
            name="search_docs",
            description="Full-text BM25 search across Excalidraw-rs governance docs, ADRs, PRD, MISSION, UPSTREAM, inventory, and session notes.",
            inputSchema={
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "limit": {"type": "integer", "default": 5},
                },
                "required": ["query"],
            },
        ),
        types.Tool(
            name="crate_impact",
            description="Inspect a target Rust crate's dependencies, dependents, upstream Excalidraw modules, and governing ADRs/docs.",
            inputSchema={
                "type": "object",
                "properties": {"crate": {"type": "string", "description": "Crate name, e.g. excalidraw-memory"}},
                "required": ["crate"],
            },
        ),
        types.Tool(
            name="list_lessons",
            description="List persisted operational and engineering lessons recorded across sessions.",
            inputSchema={
                "type": "object",
                "properties": {"limit": {"type": "integer", "default": 20}},
            },
        ),
        types.Tool(
            name="record_lesson",
            description="Persist a new verified engineering or operational lesson into LadybugDB.",
            inputSchema={
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "category": {"type": "string"},
                    "summary": {"type": "string"},
                    "status": {"type": "string", "default": "verified"},
                },
                "required": ["id", "category", "summary"],
            },
        ),
        types.Tool(
            name="sync_memory",
            description="Re-index Excalidraw-rs docs, ADRs, crate dependencies, upstream mappings, and seed lessons into LadybugDB.",
            inputSchema={"type": "object", "properties": {}},
        ),
    ]


def _resource_definitions() -> list[types.Resource]:
    return [
        types.Resource(
            uri="ladybug://schema",
            name="Excalidraw-rs Operational Memory Schema",
            description="Node and relationship tables inside excalidraw-rs.lbug",
            mimeType="application/json",
        )
    ]


def _prompt_definitions() -> list[types.Prompt]:
    return [
        types.Prompt(
            name="excalidraw_cypher_guide",
            description="Cypher query patterns for Excalidraw-rs operational memory",
        )
    ]


async def _handle_list_resources() -> list[types.Resource]:
    seq, t0 = _begin_op("resources/list", "ladybug://schema")
    _end_op(seq, "resources/list", "ladybug://schema", t0, "ok")
    return _resource_definitions()


async def _handle_read_resource(uri_str: str) -> str:
    seq, t0 = _begin_op("resources/read", uri_str)
    if uri_str == "ladybug://schema":
        _end_op(seq, "resources/read", uri_str, t0, "ok")
        return json.dumps(
            {
                "nodes": {
                    "Doc": ["path", "kind", "title", "status", "content"],
                    "Crate": ["name", "path", "layer", "browser_free", "responsibility"],
                    "UpstreamPkg": ["path", "summary"],
                    "Lesson": ["id", "category", "summary", "status", "created_at"],
                },
                "relationships": [
                    "(Crate)-[:DEPENDS_ON]->(Crate)",
                    "(Crate)-[:MAPS_FROM]->(UpstreamPkg)",
                    "(Doc)-[:GOVERNS]->(Crate)",
                    "(Doc)-[:REFERENCES_DOC]->(Doc)",
                ],
            },
            indent=2,
        )
    raise ValueError(f"Unknown resource: {uri_str}")


async def _handle_get_prompt(name: str) -> types.GetPromptResult:
    if name != "excalidraw_cypher_guide":
        raise ValueError(f"Unknown prompt: {name}")
    return types.GetPromptResult(
        description="Cypher guide for Excalidraw-rs",
        messages=[
            types.PromptMessage(
                role="user",
                content=types.TextContent(
                    type="text",
                    text=(
                        "Available node tables: Doc(path, kind, title, status, content), "
                        "Crate(name, path, layer, browser_free, responsibility), "
                        "UpstreamPkg(path, summary), Lesson(id, category, summary, status, created_at). "
                        "Prefer crate_impact, search_docs, and list_lessons before custom Cypher queries."
                    ),
                ),
            )
        ],
    )


async def _handle_list_tools() -> list[types.Tool]:
    seq, t0 = _begin_op("tools/list", "6 memory tools")
    _end_op(seq, "tools/list", "6 memory tools", t0, "ok")
    return _tool_definitions()


async def _handle_call_tool(name: str, arguments: dict) -> tuple[str, dict | list | None]:
    target = str(
        arguments.get("crate")
        or arguments.get("query")
        or arguments.get("id")
        or arguments.get("cypher", "")[:48]
        or "graph"
    )
    seq, t0 = _begin_op(f"tool:{name}", target)
    try:
        with _db_lock:
            conn = _get_conn()
            if name == "query":
                cypher = str(arguments["cypher"])
                res = conn.execute(cypher)
                rows = _rows_to_dicts(res)
                _end_op(seq, "query", target, t0, "ok", f"{len(rows)} rows")
                return json.dumps(rows, indent=2, default=str), {"rows": rows}

            if name == "search_docs":
                q = str(arguments["query"]).strip()
                limit = int(arguments.get("limit", 5))
                try:
                    res = conn.execute(
                        "CALL QUERY_FTS_INDEX('Doc', 'doc_fts', $q, top := $k) RETURN node.path AS path, node.kind AS kind, node.title AS title, score, node.content AS content",
                        {"q": q, "k": limit},
                    )
                    rows = _rows_to_dicts(res)
                except Exception:
                    res = conn.execute(
                        "MATCH (d:Doc) WHERE lower(d.title) CONTAINS lower($q) OR lower(d.content) CONTAINS lower($q) RETURN d.path AS path, d.kind AS kind, d.title AS title, 1.0 AS score, d.content AS content LIMIT $k",
                        {"q": q, "k": limit},
                    )
                    rows = _rows_to_dicts(res)
                _end_op(seq, "search_docs", q, t0, "ok", f"{len(rows)} hits")
                if not rows:
                    return "No matching docs found.", {"hits": []}
                lines = []
                hits = []
                for r in rows:
                    excerpt = str(r.get("content", "")).replace("\n", " ")[:240]
                    lines.append(
                        f"- [{r['kind']}] {r['path']} | {r['title']} (score={float(r['score']):.3f})\n  path: {sync_mod.REPO_DIR / r['path']}\n  excerpt: {excerpt}"
                    )
                    hits.append(
                        {"path": r["path"], "kind": r["kind"], "title": r["title"], "score": float(r["score"]), "excerpt": excerpt}
                    )
                return "\n".join(lines), {"hits": hits}

            if name == "crate_impact":
                crate = str(arguments["crate"]).strip()
                info_r = conn.execute(
                    "MATCH (c:Crate {name: $n}) RETURN c.name AS name, c.path AS path, c.layer AS layer, c.browser_free AS browser_free, c.responsibility AS responsibility",
                    {"n": crate},
                )
                info = _rows_to_dicts(info_r)
                if not info:
                    _end_op(seq, "crate_impact", crate, t0, "ok", "unknown crate")
                    return f"Unknown crate: {crate}", {"crate": crate, "found": False}
                c = info[0]
                deps = [r["dep"] for r in _rows_to_dicts(conn.execute("MATCH (:Crate {name: $n})-[:DEPENDS_ON]->(d:Crate) RETURN d.name AS dep", {"n": crate}))]
                rev = [r["rev"] for r in _rows_to_dicts(conn.execute("MATCH (r:Crate)-[:DEPENDS_ON]->(:Crate {name: $n}) RETURN r.name AS rev", {"n": crate}))]
                ups = [r["u"] for r in _rows_to_dicts(conn.execute("MATCH (:Crate {name: $n})-[:MAPS_FROM]->(u:UpstreamPkg) RETURN u.path AS u", {"n": crate}))]
                docs = _rows_to_dicts(conn.execute("MATCH (d:Doc)-[:GOVERNS]->(:Crate {name: $n}) RETURN d.path AS path, d.kind AS kind, d.title AS title", {"n": crate}))
                _end_op(seq, "crate_impact", crate, t0, "ok", f"{len(deps)} deps, {len(docs)} docs")
                out = [
                    f"Crate: {c['name']} ({c['path']})",
                    f"Layer: {c['layer']} | browser_free={c['browser_free']}",
                    f"Responsibility: {c['responsibility']}",
                    f"Depends on: {', '.join(deps) if deps else 'none'}",
                    f"Depended on by: {', '.join(rev) if rev else 'none'}",
                    "Mapped from excalidraw/excalidraw:",
                    *([f"  - {u}" for u in ups] if ups else ["  - none"]),
                    "Governing docs & ADRs:",
                    *([f"  - {d['path']} [{d['kind']}]: {d['title']}" for d in docs] if docs else ["  - none"]),
                ]
                return "\n".join(out), {"crate": c, "dependsOn": deps, "usedBy": rev, "upstream": ups, "docs": docs}

            if name == "list_lessons":
                limit = int(arguments.get("limit", 20))
                rows = _rows_to_dicts(
                    conn.execute(
                        "MATCH (l:Lesson) RETURN l.id AS id, l.category AS category, l.status AS status, l.created_at AS created_at, l.summary AS summary ORDER BY l.created_at DESC LIMIT $k",
                        {"k": limit},
                    )
                )
                _end_op(seq, "list_lessons", f"limit={limit}", t0, "ok", f"{len(rows)} lessons")
                lines = [f"- {r['id']} [{r['category']} | {r['status']} | {r['created_at']}]: {r['summary']}" for r in rows]
                return ("\n".join(lines) if lines else "No lessons recorded."), {"lessons": rows}

            if name == "record_lesson":
                today = datetime.date.today().isoformat()
                conn.execute(
                    "MERGE (l:Lesson {id: $id}) SET l.category = $cat, l.summary = $sum, l.status = $st, l.created_at = $dt",
                    {
                        "id": str(arguments["id"]),
                        "cat": str(arguments["category"]),
                        "sum": str(arguments["summary"]),
                        "st": str(arguments.get("status", "verified")),
                        "dt": today,
                    },
                )
                _end_op(seq, "record_lesson", str(arguments["id"]), t0, "ok", today)
                return f"Recorded lesson '{arguments['id']}' ({today}).", {"id": str(arguments["id"]), "date": today}

            if name == "sync_memory":
                stats = sync_mod.sync_connection(conn)
                _end_op(seq, "sync_memory", "full sync", t0, "ok", f"{stats['docs']} docs")
                return f"Synced LadybugDB memory: {stats['docs']} docs, {stats['crates']} crates, {stats['lessons']} lessons.", stats

            raise ValueError(f"Unknown tool: {name}")
    except Exception as exc:
        _end_op(seq, f"tool:{name}", target, t0, "error", str(exc))
        raise


if hasattr(Server, "call_tool"):
    app_mcp = Server("ladybug-memory")

    @app_mcp.list_resources()
    async def list_resources() -> list[types.Resource]:
        return await _handle_list_resources()

    @app_mcp.read_resource()
    async def read_resource(uri: types.AnyUrl) -> str:
        return await _handle_read_resource(str(uri))

    @app_mcp.list_prompts()
    async def list_prompts() -> list[types.Prompt]:
        return _prompt_definitions()

    @app_mcp.get_prompt()
    async def get_prompt(name: str, arguments: dict[str, str] | None = None) -> types.GetPromptResult:
        return await _handle_get_prompt(name)

    @app_mcp.list_tools()
    async def list_tools() -> list[types.Tool]:
        return await _handle_list_tools()

    @app_mcp.call_tool()
    async def call_tool(name: str, arguments: dict) -> list[types.TextContent]:
        text, _structured = await _handle_call_tool(name, arguments or {})
        return [types.TextContent(type="text", text=text)]
else:
    async def _v2_list_resources(_ctx, _params) -> types.ListResourcesResult:
        return types.ListResourcesResult(resources=await _handle_list_resources())

    async def _v2_read_resource(_ctx, params: types.ReadResourceRequestParams) -> types.ReadResourceResult:
        text = await _handle_read_resource(str(params.uri))
        return types.ReadResourceResult(
            contents=[types.TextResourceContents(uri=params.uri, text=text, mimeType="application/json")]
        )

    async def _v2_list_prompts(_ctx, _params) -> types.ListPromptsResult:
        return types.ListPromptsResult(prompts=_prompt_definitions())

    async def _v2_get_prompt(_ctx, params: types.GetPromptRequestParams) -> types.GetPromptResult:
        return await _handle_get_prompt(params.name)

    async def _v2_list_tools(_ctx, _params) -> types.ListToolsResult:
        return types.ListToolsResult(tools=await _handle_list_tools())

    async def _v2_call_tool(_ctx, params: types.CallToolRequestParams) -> types.CallToolResult:
        text, structured = await _handle_call_tool(params.name, dict(params.arguments or {}))
        return types.CallToolResult(
            content=[types.TextContent(type="text", text=text)],
            structuredContent=structured,
        )

    app_mcp = Server(
        "ladybug-memory",
        on_list_resources=_v2_list_resources,
        on_read_resource=_v2_read_resource,
        on_list_prompts=_v2_list_prompts,
        on_get_prompt=_v2_get_prompt,
        on_list_tools=_v2_list_tools,
        on_call_tool=_v2_call_tool,
    )


def _watched_fingerprint() -> tuple:
    roots = [sync_mod.APPLET_ROOT, sync_mod.REPO_DIR]
    items: list[tuple[str, int, int]] = []
    fixed = ("MISSION.md", "PRD.md", "engineering.md", "UPSTREAM.md", "README.md", "FACTORY.md", "FACTORY_RULES.md", "AGENTS.md")
    for root in roots:
        if not root.exists():
            continue
        for rel in fixed:
            p = root / rel
            if p.is_file():
                st = p.stat()
                items.append((str(p), st.st_mtime_ns, st.st_size))
        for sub in (root / "docs", root / "crates", root / "factory"):
            if not sub.exists():
                continue
            for p in sorted(sub.rglob("*")):
                if p.is_file() and p.suffix in (".md", ".toml", ".json"):
                    st = p.stat()
                    items.append((str(p), st.st_mtime_ns, st.st_size))
    return tuple(items)


def run_sync_now(trigger: str = "http:/sync") -> dict:
    seq, t0 = _begin_op("sync_memory", trigger)
    try:
        with _db_lock:
            conn = _get_conn()
            stats = sync_mod.sync_connection(conn)
        _end_op(
            seq,
            "sync_memory",
            trigger,
            t0,
            "ok",
            f"{stats['docs']} docs, {stats['crates']} crates",
        )
        return {"ok": True, **stats}
    except Exception as exc:
        _end_op(seq, "sync_memory", trigger, t0, "error", str(exc))
        raise


def _doc_watch_loop() -> None:
    last_fp = _watched_fingerprint()
    while True:
        time.sleep(WATCH_INTERVAL_SEC)
        try:
            cur_fp = _watched_fingerprint()
            if cur_fp != last_fp:
                last_fp = cur_fp
                stats = run_sync_now("auto file watcher")
                logger.info("Auto-synced LadybugDB after workspace file change: %s", stats)
        except Exception as exc:
            logger.warning("Auto-watch sync skipped: %s", exc)


def build_starlette_app() -> Starlette:
    sse = SseServerTransport("/messages/")
    session_manager = StreamableHTTPSessionManager(app=app_mcp, stateless=True)

    @contextlib.asynccontextmanager
    async def lifespan(_app: Starlette):
        async with session_manager.run():
            yield

    async def handle_sse(request):
        async with sse.connect_sse(request.scope, request.receive, request._send) as streams:
            await app_mcp.run(streams[0], streams[1], app_mcp.create_initialization_options())
        return _NoopResponse()

    async def health(_request):
        return JSONResponse(_get_health_payload())

    async def activity(_request):
        with _activity_lock:
            return JSONResponse({"ok": True, "activeOp": _active_op, "events": list(_activity_log)})

    async def graph(_request):
        return JSONResponse(_get_graph_payload())

    async def sync_endpoint(_request):
        return JSONResponse(run_sync_now("live workspace sync"))

    starlette_app = Starlette(
        lifespan=lifespan,
        routes=[
            Route("/health", endpoint=health, methods=["GET"]),
            Route("/activity", endpoint=activity, methods=["GET"]),
            Route("/graph", endpoint=graph, methods=["GET"]),
            Route("/sync", endpoint=sync_endpoint, methods=["POST"]),
            Route("/sse", endpoint=handle_sse, methods=["GET"]),
            Mount("/messages/", app=sse.handle_post_message),
            Mount("/mcp", app=session_manager.handle_request),
        ],
    )
    starlette_app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    return starlette_app


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--transport", default="sse", choices=["sse"])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=3177)
    args = parser.parse_args()

    PID_FILE.parent.mkdir(parents=True, exist_ok=True)
    PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    _get_conn()
    watcher = threading.Thread(target=_doc_watch_loop, daemon=True)
    watcher.start()
    logger.info("LadybugDB MCP server ready (/mcp + /sse + live watcher) on %s", DB_PATH)
    uvicorn.run(build_starlette_app(), host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()

