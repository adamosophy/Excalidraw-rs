#!/usr/bin/env python3
"""Supervised LadybugDB MCP SSE server for Excalidraw-rs operational project memory."""
from __future__ import annotations

import argparse
import contextlib
import datetime
import json
import logging
import sys
import threading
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

DB_DIR = Path("/root/.factory-cache/ladybug-memory")
DB_PATH = DB_DIR / "excalidraw-rs.lbug"

logging.basicConfig(level=logging.INFO, format="[ladybug] %(levelname)s - %(message)s")
logger = logging.getLogger("ladybug_memory_mcp")

_db_lock = threading.RLock()
_db: lb.Database | None = None
_conn: lb.Connection | None = None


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
            res = _conn.execute("MATCH (d:Doc) RETURN count(d) AS c")
            row = res.get_next() if res.has_next() else [0]
            if not row or row[0] == 0:
                stats = sync_mod.sync_connection(_conn)
                logger.info("Initial sync complete: %s", stats)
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


app_mcp = Server("ladybug-memory")


@app_mcp.list_resources()
async def list_resources() -> list[types.Resource]:
    return [
        types.Resource(
            uri="ladybug://schema",
            name="Excalidraw-rs Operational Memory Schema",
            description="Node and relationship tables inside excalidraw-rs.lbug",
            mimeType="application/json",
        )
    ]


@app_mcp.read_resource()
async def read_resource(uri: types.AnyUrl) -> str:
    if str(uri) == "ladybug://schema":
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
    raise ValueError(f"Unknown resource: {uri}")


@app_mcp.list_prompts()
async def list_prompts() -> list[types.Prompt]:
    return [
        types.Prompt(
            name="excalidraw_cypher_guide",
            description="Cypher query patterns for Excalidraw-rs operational memory",
        )
    ]


@app_mcp.get_prompt()
async def get_prompt(name: str, arguments: dict[str, str] | None = None) -> types.GetPromptResult:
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


@app_mcp.list_tools()
async def list_tools() -> list[types.Tool]:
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
            description="Full-text BM25 search across Excalidraw-rs governance docs, ADRs, PRD, MISSION, UPSTREAM, and session notes.",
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


@app_mcp.call_tool()
async def call_tool(name: str, arguments: dict) -> list[types.TextContent]:
    with _db_lock:
        conn = _get_conn()
        if name == "query":
            cypher = str(arguments["cypher"])
            res = conn.execute(cypher)
            rows = _rows_to_dicts(res)
            return [types.TextContent(type="text", text=json.dumps(rows, indent=2, default=str))]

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
            if not rows:
                return [types.TextContent(type="text", text="No matching docs found.")]
            lines = []
            for r in rows:
                excerpt = str(r.get("content", "")).replace("\n", " ")[:240]
                lines.append(
                    f"- [{r['kind']}] {r['path']} | {r['title']} (score={float(r['score']):.3f})\n  path: {sync_mod.REPO_DIR / r['path']}\n  excerpt: {excerpt}"
                )
            return [types.TextContent(type="text", text="\n".join(lines))]

        if name == "crate_impact":
            crate = str(arguments["crate"]).strip()
            info_r = conn.execute(
                "MATCH (c:Crate {name: $n}) RETURN c.name AS name, c.path AS path, c.layer AS layer, c.browser_free AS browser_free, c.responsibility AS responsibility",
                {"n": crate},
            )
            info = _rows_to_dicts(info_r)
            if not info:
                return [types.TextContent(type="text", text=f"Unknown crate: {crate}")]
            c = info[0]
            deps = [r["dep"] for r in _rows_to_dicts(conn.execute("MATCH (:Crate {name: $n})-[:DEPENDS_ON]->(d:Crate) RETURN d.name AS dep", {"n": crate}))]
            rev = [r["rev"] for r in _rows_to_dicts(conn.execute("MATCH (r:Crate)-[:DEPENDS_ON]->(:Crate {name: $n}) RETURN r.name AS rev", {"n": crate}))]
            ups = [r["u"] for r in _rows_to_dicts(conn.execute("MATCH (:Crate {name: $n})-[:MAPS_FROM]->(u:UpstreamPkg) RETURN u.path AS u", {"n": crate}))]
            docs = _rows_to_dicts(conn.execute("MATCH (d:Doc)-[:GOVERNS]->(:Crate {name: $n}) RETURN d.path AS path, d.kind AS kind, d.title AS title", {"n": crate}))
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
            return [types.TextContent(type="text", text="\n".join(out))]

        if name == "list_lessons":
            limit = int(arguments.get("limit", 20))
            rows = _rows_to_dicts(
                conn.execute(
                    "MATCH (l:Lesson) RETURN l.id AS id, l.category AS category, l.status AS status, l.created_at AS created_at, l.summary AS summary ORDER BY l.created_at DESC LIMIT $k",
                    {"k": limit},
                )
            )
            lines = [f"- {r['id']} [{r['category']} | {r['status']} | {r['created_at']}]: {r['summary']}" for r in rows]
            return [types.TextContent(type="text", text="\n".join(lines) if lines else "No lessons recorded.")]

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
            return [types.TextContent(type="text", text=f"Recorded lesson '{arguments['id']}' ({today}).")]

        if name == "sync_memory":
            stats = sync_mod.sync_connection(conn)
            return [types.TextContent(type="text", text=f"Synced LadybugDB memory: {stats['docs']} docs, {stats['crates']} crates, {stats['lessons']} lessons.")]

        raise ValueError(f"Unknown tool: {name}")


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

    starlette_app = Starlette(
        lifespan=lifespan,
        routes=[
            Route("/health", endpoint=health, methods=["GET"]),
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

    _get_conn()
    logger.info("LadybugDB MCP server ready (/mcp + /sse) on %s", DB_PATH)
    uvicorn.run(build_starlette_app(), host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
