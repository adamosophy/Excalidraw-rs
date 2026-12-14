#!/usr/bin/env python3
"""Supervised LadybugDB MCP SSE server for Excalidraw-rs operational project memory."""
from __future__ import annotations

import argparse
from collections import OrderedDict, deque
import contextlib
import datetime
import gc
import json
import logging
import os
import re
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
import session_dbos

CACHE_DIR = Path(os.environ.get("FACTORY_CACHE_DIR", "/root/.factory-cache"))
DB_PATH = Path(os.environ.get("LADYBUG_DB_PATH", str(CACHE_DIR / "ladybug-memory/excalidraw-rs.lbug")))
DB_DIR = DB_PATH.parent
PID_FILE = Path(os.environ.get("LADYBUG_PID_FILE", "/tmp/ladybug-mcp.pid"))
WATCH_INTERVAL_SEC = max(2.0, float(os.environ.get("LADYBUG_WATCH_INTERVAL_SEC", "15" if os.environ.get("FACTORY_LOW_RAM") == "1" else "4")))
IDLE_UNLOAD_SEC = max(0, int(os.environ.get("LADYBUG_IDLE_UNLOAD_SEC", "900" if os.environ.get("FACTORY_LOW_RAM") == "1" else "0")))
MAX_OPEN_DBS = max(1, int(os.environ.get("LADYBUG_MAX_OPEN_DBS", "3" if os.environ.get("FACTORY_LOW_RAM") == "1" else "8")))
DEFAULT_REPO_ID = os.environ.get("FACTORY_DEFAULT_REPO_ID", "excalidraw-rs")
SAFE_SEGMENT_RE = re.compile(r"[^a-zA-Z0-9._-]+")

logging.basicConfig(level=logging.INFO, format="[ladybug] %(levelname)s - %(message)s")
logger = logging.getLogger("ladybug_memory_mcp")

_db_lock = threading.RLock()
_slots: OrderedDict[str, dict] = OrderedDict()
_cached_counts: dict[str, dict] = {}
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


def _safe_segment(raw: str | None, fallback: str) -> str:
    cleaned = SAFE_SEGMENT_RE.sub("-", (raw or "").strip())
    cleaned = re.sub(r"\.{2,}|-{2,}", "-", cleaned).strip(".-")
    return (cleaned[:80] or fallback).lower()


def _resolve_volume_spec(
    repo_id: str | None = None,
    layer: str | None = None,
    user_id: str | None = None,
    branch: str | None = None,
) -> tuple[str, str, Path]:
    norm_layer = "overlay" if (layer or "").strip().lower() == "overlay" else "canonical"
    norm_repo = _safe_segment(repo_id, DEFAULT_REPO_ID)
    base_dir = DB_DIR.resolve()
    if norm_layer == "overlay":
        norm_user = _safe_segment(user_id, "anonymous")
        norm_branch = _safe_segment(branch, "main")
        target = (base_dir / "tenants" / norm_user / "repos" / norm_repo / "branches" / norm_branch / "overlay.lbug").resolve()
        vol_key = f"overlay:{norm_user}:{norm_repo}:{norm_branch}"
    else:
        if norm_repo == _safe_segment(DEFAULT_REPO_ID, "excalidraw-rs"):
            target = DB_PATH.resolve()
        else:
            target = (base_dir / "repos" / norm_repo / "canonical.lbug").resolve()
        vol_key = f"canonical:{norm_repo}"
    if os.path.commonpath([str(base_dir), str(target)]) != str(base_dir):
        raise ValueError(f"Resolved DB path escapes memory root: {target}")
    return vol_key, norm_layer, target


def _close_slot(vol_key: str, reason: str) -> None:
    slot = _slots.pop(vol_key, None)
    if not slot:
        return
    try:
        conn = slot.get("conn")
        db = slot.get("db")
        slot["conn"] = None
        slot["db"] = None
        if conn is not None and hasattr(conn, "close"):
            conn.close()
        if db is not None and hasattr(db, "close"):
            db.close()
        del conn
        del db
    except Exception as exc:
        logger.warning("Closing LadybugDB volume %s (%s): %s", vol_key, reason, exc)
    gc.collect()
    seq, t0 = _begin_op(reason, vol_key)
    _end_op(seq, reason, vol_key, t0, "ok", str(slot.get("db_path", "")))
    logger.info("Unloaded LadybugDB volume %s (%s)", vol_key, reason)


def _evict_if_over_limit() -> None:
    while len(_slots) >= MAX_OPEN_DBS:
        oldest_key = next(iter(_slots))
        _close_slot(oldest_key, "lru_evict")


def _get_conn(
    repo_id: str | None = None,
    layer: str | None = None,
    user_id: str | None = None,
    branch: str | None = None,
) -> tuple[lb.Connection, str, str, Path]:
    vol_key, norm_layer, target_path = _resolve_volume_spec(repo_id, layer, user_id, branch)
    with _db_lock:
        slot = _slots.get(vol_key)
        if slot is not None:
            slot["last_used_mono"] = time.monotonic()
            slot["last_used_at"] = _iso_now()
            _slots.move_to_end(vol_key)
            return slot["conn"], vol_key, norm_layer, target_path

        _evict_if_over_limit()
        target_path.parent.mkdir(parents=True, exist_ok=True)
        is_new_file = not target_path.exists()
        db = lb.Database(str(target_path))
        conn = lb.Connection(db)
        sync_mod.ensure_schema(conn)
        if norm_layer == "canonical" and (is_new_file or vol_key == f"canonical:{_safe_segment(DEFAULT_REPO_ID, 'excalidraw-rs')}"):
            seq, t0 = _begin_op("sync_memory", f"{vol_key} startup")
            try:
                stats = sync_mod.sync_connection(conn)
                _end_op(seq, "sync_memory", f"{vol_key} startup", t0, "ok", f"{stats['docs']} docs, {stats['crates']} crates")
                logger.info("Volume %s sync complete: %s", vol_key, stats)
            except Exception as exc:
                _end_op(seq, "sync_memory", f"{vol_key} startup", t0, "error", str(exc))
                raise
        _slots[vol_key] = {
            "db": db,
            "conn": conn,
            "layer": norm_layer,
            "db_path": target_path,
            "last_used_mono": time.monotonic(),
            "last_used_at": _iso_now(),
        }
        return conn, vol_key, norm_layer, target_path


def _rows_to_dicts(res) -> list[dict]:
    cols = res.get_column_names()
    out = []
    while res.has_next():
        vals = res.get_next()
        out.append({c: v for c, v in zip(cols, vals)})
    return out


def _read_counts(conn: lb.Connection) -> dict:
    counts = {}
    for label, key in [("Doc", "docs"), ("Crate", "crates"), ("UpstreamPkg", "upstream_packages"), ("Lesson", "lessons")]:
        r = conn.execute(f"MATCH (n:{label}) RETURN count(n)")
        counts[key] = r.get_next()[0] if r.has_next() else 0
    return counts


def _get_health_payload(
    repo_id: str | None = None,
    layer: str | None = None,
    user_id: str | None = None,
    branch: str | None = None,
) -> dict:
    vol_key, norm_layer, target_path = _resolve_volume_spec(repo_id, layer, user_id, branch)
    with _db_lock:
        slot = _slots.get(vol_key)
        if slot is not None:
            counts = _read_counts(slot["conn"])
            _cached_counts[vol_key] = counts
            return {
                "ok": True,
                "volumeKey": vol_key,
                "layer": norm_layer,
                "db_path": str(target_path),
                "sessionLoaded": True,
                "idleUnloadSec": IDLE_UNLOAD_SEC,
                "maxOpenDbs": MAX_OPEN_DBS,
                "openVolumes": len(_slots),
                **counts,
            }
        cached = _cached_counts.get(vol_key)
        if cached is not None and IDLE_UNLOAD_SEC > 0:
            return {
                "ok": True,
                "volumeKey": vol_key,
                "layer": norm_layer,
                "db_path": str(target_path),
                "sessionLoaded": False,
                "idleUnloadSec": IDLE_UNLOAD_SEC,
                "maxOpenDbs": MAX_OPEN_DBS,
                "openVolumes": len(_slots),
                **cached,
            }
        conn, vol_key, norm_layer, target_path = _get_conn(repo_id, layer, user_id, branch)
        counts = _read_counts(conn)
        _cached_counts[vol_key] = counts
        return {
            "ok": True,
            "volumeKey": vol_key,
            "layer": norm_layer,
            "db_path": str(target_path),
            "sessionLoaded": True,
            "idleUnloadSec": IDLE_UNLOAD_SEC,
            "maxOpenDbs": MAX_OPEN_DBS,
            "openVolumes": len(_slots),
            **counts,
        }


def _get_graph_payload(
    repo_id: str | None = None,
    layer: str | None = None,
    user_id: str | None = None,
    branch: str | None = None,
) -> dict:
    with _db_lock:
        conn, vol_key, norm_layer, target_path = _get_conn(repo_id, layer, user_id, branch)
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
        docs = sync_mod.enrich_doc_rows(
            _rows_to_dicts(
                conn.execute(
                    "MATCH (d:Doc) RETURN d.path AS path, d.kind AS kind, d.title AS title, d.status AS status, left(d.content, 240) AS excerpt ORDER BY d.kind, d.path"
                )
            )
        )
        lessons = _rows_to_dicts(
            conn.execute(
                "MATCH (l:Lesson) RETURN l.id AS id, l.category AS category, l.summary AS summary, l.status AS status, l.created_at AS createdAt ORDER BY l.created_at DESC, l.id"
            )
        )
        return {
            "ok": True,
            "volumeKey": vol_key,
            "layer": norm_layer,
            "dbPath": str(target_path),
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
        types.Tool(
            name="promote_lesson",
            description="Promote a verified lesson from a user/branch overlay into the canonical shared repository volume.",
            inputSchema={
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "category": {"type": "string"},
                    "summary": {"type": "string"},
                    "repoId": {"type": "string"},
                },
                "required": ["id", "category", "summary"],
            },
        ),
        types.Tool(
            name="session_context",
            description="Recover recent durable DBOS session turns, architectural decisions, and open questions (ideal after compaction).",
            inputSchema={
                "type": "object",
                "properties": {
                    "repoId": {"type": "string"},
                    "visibility": {"type": "string", "enum": ["all", "shared", "personal"], "default": "all"},
                    "branch": {"type": "string"},
                    "githubLogin": {"type": "string"},
                    "authorEmail": {"type": "string"},
                    "limit": {"type": "integer", "default": 12},
                },
            },
        ),
        types.Tool(
            name="session_record",
            description="Durably record a session turn, chat turn, discussion, decision, or note via DBOS workflow checkpointing.",
            inputSchema={
                "type": "object",
                "properties": {
                    "repoId": {"type": "string"},
                    "branch": {"type": "string"},
                    "visibility": {"type": "string", "enum": ["shared", "personal"], "default": "shared"},
                    "authorEmail": {"type": "string"},
                    "githubLogin": {"type": "string"},
                    "sessionId": {"type": "string"},
                    "actionType": {"type": "string", "default": "chat-turn"},
                    "title": {"type": "string"},
                    "summary": {"type": "string"},
                    "userPrompt": {"type": "string"},
                    "decisions": {"type": "string"},
                    "assistantSummary": {"type": "string"},
                    "openQuestions": {"type": "string"},
                    "filesChanged": {"type": "array", "items": {"type": "string"}},
                    "metadata": {"type": "object"},
                },
                "required": ["title", "summary"],
            },
        ),
        types.Tool(
            name="session_search",
            description="Search durable DBOS session turns, files, authors, and structured metadata using BM25/TSVECTOR ranking.",
            inputSchema={
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "repoId": {"type": "string"},
                    "visibility": {"type": "string", "enum": ["all", "shared", "personal"], "default": "all"},
                    "branch": {"type": "string"},
                    "actionType": {"type": "string"},
                    "githubLogin": {"type": "string"},
                    "sort": {"type": "string", "default": "newest"},
                    "limit": {"type": "integer", "default": 20},
                },
                "required": ["query"],
            },
        ),
        types.Tool(
            name="session_sql",
            description="Execute a validated read-only SELECT/WITH SQL query or preset against DBOS session_events.",
            inputSchema={
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "preset": {
                        "type": "string",
                        "enum": [
                            "recent_events",
                            "chat_history",
                            "by_author",
                            "by_action_type",
                            "recent_decisions",
                            "dbos_workflows",
                        ],
                    },
                    "page": {"type": "integer", "default": 1},
                    "pageSize": {"type": "integer", "default": 200},
                },
            },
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
        or arguments.get("preset")
        or arguments.get("title")
        or arguments.get("id")
        or arguments.get("cypher", "")[:48]
        or "graph"
    )
    seq, t0 = _begin_op(f"tool:{name}", target)
    try:
        if name == "session_context":
            ctx_payload = session_dbos.get_session_context(
                repo_id=arguments.get("repoId"),
                visibility=arguments.get("visibility", "all"),
                branch=arguments.get("branch"),
                github_login=arguments.get("githubLogin"),
                author_email=arguments.get("authorEmail"),
                limit=int(arguments.get("limit", 12)),
            )
            _end_op(seq, "session_context", target, t0, "ok", f"{len(ctx_payload.get('recentEvents', []))} events")
            return json.dumps(ctx_payload, indent=2, default=str), ctx_payload

        if name == "session_record":
            saved_ev = session_dbos.record_session_event(arguments)
            # Project high-signal shared architectural decisions into LadybugDB Lessons cleanly
            if saved_ev.get("visibility") == "shared" and saved_ev.get("actionType") == "decision":
                try:
                    with _db_lock:
                        c_conn, c_key, _, _ = _get_conn(saved_ev.get("repoId"), "canonical", None, None)
                        c_conn.execute(
                            "MERGE (l:Lesson {id: $id}) SET l.category = 'decision', l.summary = $sum, l.status = 'dbos', l.created_at = $dt",
                            {
                                "id": f"dbos-{saved_ev['eventId'][:32]}",
                                "sum": f"{saved_ev['title']}: {saved_ev['summary'][:320]}",
                                "dt": str(saved_ev.get("createdAt", ""))[:10] or datetime.date.today().isoformat(),
                            },
                        )
                        _cached_counts[c_key] = _read_counts(c_conn)
                except Exception as proj_exc:
                    logger.warning("Ladybug projection skipped: %s", proj_exc)
            _end_op(seq, "session_record", saved_ev.get("title", target), t0, "ok", saved_ev.get("eventId", ""))
            return json.dumps({"ok": True, "event": saved_ev}, indent=2, default=str), {"ok": True, "event": saved_ev}

        if name == "session_search":
            res_payload = session_dbos.list_session_events(
                repo_id=arguments.get("repoId"),
                visibility=arguments.get("visibility", "all"),
                branch=arguments.get("branch"),
                action_type=arguments.get("actionType"),
                github_login=arguments.get("githubLogin"),
                query=arguments.get("query"),
                limit=int(arguments.get("limit", 20)),
            )
            _end_op(seq, "session_search", str(arguments.get("query", "")), t0, "ok", f"{len(res_payload.get('events', []))} hits")
            return json.dumps(res_payload, indent=2, default=str), res_payload

        if name == "session_sql":
            sql_payload = session_dbos.execute_read_only_sql(
                arguments.get("query") or arguments.get("sql"),
                preset=arguments.get("preset"),
                page=int(arguments.get("page") or 1),
                page_size=int(arguments.get("pageSize") or arguments.get("limit") or 200),
            )
            _end_op(seq, "session_sql", arguments.get("preset") or "custom SELECT", t0, "ok", f"{sql_payload.get('rowCount', 0)} rows")
            return json.dumps(sql_payload, indent=2, default=str), sql_payload

        repo_arg = arguments.get("repoId")
        layer_arg = arguments.get("layer")
        user_arg = arguments.get("userId")
        branch_arg = arguments.get("branch")
        with _db_lock:
            if name == "promote_lesson":
                canon_conn, canon_key, _canon_layer, _canon_path = _get_conn(repo_arg, "canonical", None, None)
                today = datetime.date.today().isoformat()
                canon_conn.execute(
                    "MERGE (l:Lesson {id: $id}) SET l.category = $cat, l.summary = $sum, l.status = 'canonical', l.created_at = $dt",
                    {
                        "id": str(arguments["id"]),
                        "cat": str(arguments["category"]),
                        "sum": str(arguments["summary"]),
                        "dt": today,
                    },
                )
                _cached_counts[canon_key] = _read_counts(canon_conn)
                _end_op(seq, "promote_lesson", str(arguments["id"]), t0, "ok", canon_key)
                return f"Promoted lesson '{arguments['id']}' to {canon_key}.", {"id": str(arguments["id"]), "volumeKey": canon_key, "date": today}

            conn, vol_key, _norm_layer, _db_path = _get_conn(repo_arg, layer_arg, user_arg, branch_arg)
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


def run_sync_now(
    trigger: str = "http:/sync",
    repo_id: str | None = None,
    layer: str | None = None,
    user_id: str | None = None,
    branch: str | None = None,
) -> dict:
    seq, t0 = _begin_op("sync_memory", trigger)
    try:
        with _db_lock:
            conn, vol_key, norm_layer, _path = _get_conn(repo_id, layer, user_id, branch)
            stats = sync_mod.sync_connection(conn)
            _cached_counts[vol_key] = _read_counts(conn)
        _end_op(
            seq,
            "sync_memory",
            trigger,
            t0,
            "ok",
            f"{vol_key}: {stats['docs']} docs, {stats['crates']} crates",
        )
        return {"ok": True, "volumeKey": vol_key, "layer": norm_layer, **stats}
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


def _idle_reap_loop() -> None:
    if IDLE_UNLOAD_SEC <= 0:
        return
    interval = max(5.0, min(30.0, IDLE_UNLOAD_SEC / 2.0))
    while True:
        time.sleep(interval)
        try:
            now = time.monotonic()
            with _db_lock:
                stale_keys = [
                    key
                    for key, slot in list(_slots.items())
                    if (now - float(slot.get("last_used_mono", now))) >= IDLE_UNLOAD_SEC
                ]
                for key in stale_keys:
                    slot = _slots.get(key)
                    if slot is not None:
                        try:
                            _cached_counts[key] = _read_counts(slot["conn"])
                        except Exception:
                            pass
                    _close_slot(key, "idle_unload")
        except Exception as exc:
            logger.warning("Idle volume reaper error: %s", exc)


def _volume_params(request) -> tuple[str | None, str | None, str | None, str | None]:
    q = request.query_params
    h = request.headers
    return (
        q.get("repoId") or h.get("x-exo-repo-id"),
        q.get("layer") or h.get("x-exo-memory-layer"),
        q.get("userId") or h.get("x-exo-user-id"),
        q.get("branch") or h.get("x-exo-branch"),
    )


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

    async def health(request):
        repo_id, layer, user_id, branch = _volume_params(request)
        return JSONResponse(_get_health_payload(repo_id, layer, user_id, branch))

    async def volumes(_request):
        with _db_lock:
            open_list = [
                {
                    "volumeKey": key,
                    "layer": slot["layer"],
                    "dbPath": str(slot["db_path"]),
                    "lastUsedAt": slot["last_used_at"],
                    "idleSec": round(max(0.0, time.monotonic() - float(slot["last_used_mono"])), 1),
                    "loaded": True,
                }
                for key, slot in _slots.items()
            ]
            return JSONResponse({
                "ok": True,
                "idleUnloadSec": IDLE_UNLOAD_SEC,
                "maxOpenDbs": MAX_OPEN_DBS,
                "openCount": len(open_list),
                "openVolumes": open_list,
                "knownVolumes": list(_cached_counts.keys()),
            })

    async def activity(_request):
        with _activity_lock:
            return JSONResponse({"ok": True, "activeOp": _active_op, "events": list(_activity_log)})

    async def graph(request):
        repo_id, layer, user_id, branch = _volume_params(request)
        return JSONResponse(_get_graph_payload(repo_id, layer, user_id, branch))

    async def sync_endpoint(request):
        repo_id, layer, user_id, branch = _volume_params(request)
        return JSONResponse(run_sync_now("live workspace sync", repo_id, layer, user_id, branch))

    async def session_status_ep(request):
        repo_id = request.query_params.get("repoId") or request.headers.get("x-exo-repo-id")
        return JSONResponse(session_dbos.get_session_status(repo_id=repo_id))

    async def session_context_ep(request):
        q = request.query_params
        h = request.headers
        seq, t0 = _begin_op("session_context", q.get("repoId") or "all")
        try:
            payload = session_dbos.get_session_context(
                repo_id=q.get("repoId") or h.get("x-exo-repo-id"),
                visibility=q.get("visibility") or "all",
                branch=q.get("branch") or h.get("x-exo-branch"),
                github_login=q.get("githubLogin") or h.get("x-exo-github-login"),
                author_email=q.get("authorEmail") or h.get("x-exo-author-email"),
                limit=int(q.get("limit") or 12),
            )
            _end_op(seq, "session_context", q.get("repoId") or "all", t0, "ok", f"{len(payload.get('recentEvents', []))} events")
            return JSONResponse(payload)
        except Exception as exc:
            _end_op(seq, "session_context", q.get("repoId") or "all", t0, "error", str(exc))
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_events_get_ep(request):
        q = request.query_params
        h = request.headers
        before_raw = q.get("beforeId")
        before_id = int(before_raw) if before_raw and before_raw.isdigit() else None
        seq, t0 = _begin_op("session_search" if q.get("q") else "session_log", q.get("q") or q.get("repoId") or "stream")
        try:
            payload = session_dbos.list_session_events(
                repo_id=q.get("repoId") or h.get("x-exo-repo-id"),
                visibility=q.get("visibility") or "all",
                branch=q.get("branch") or h.get("x-exo-branch"),
                action_type=q.get("actionType"),
                author=q.get("author"),
                github_login=q.get("githubLogin") or h.get("x-exo-github-login"),
                author_email=q.get("authorEmail") or h.get("x-exo-author-email"),
                query=q.get("q") or q.get("query"),
                before_id=before_id,
                sort=q.get("sort") or "newest",
                limit=int(q.get("limit") or 40),
            )
            _end_op(seq, "session_search" if q.get("q") else "session_log", q.get("q") or "stream", t0, "ok", f"{len(payload.get('events', []))} rows")
            return JSONResponse(payload)
        except Exception as exc:
            _end_op(seq, "session_log", "stream", t0, "error", str(exc))
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_events_post_ep(request):
        seq, t0 = _begin_op("session_record", "session_events")
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError("JSON object required")
            saved = session_dbos.record_session_event(body)
            _end_op(seq, "session_record", saved.get("title", "event"), t0, "ok", saved.get("eventId", ""))
            return JSONResponse({"ok": True, "event": saved}, status_code=201)
        except Exception as exc:
            _end_op(seq, "session_record", "session_events", t0, "error", str(exc))
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_sql_ep(request):
        seq, t0 = _begin_op("session_sql", "read-only SQL")
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError("JSON object required")
            payload = session_dbos.execute_read_only_sql(
                body.get("query") or body.get("sql"),
                preset=body.get("preset"),
                page=int(body.get("page") or 1),
                page_size=int(body.get("pageSize") or body.get("limit") or 200),
            )
            _end_op(seq, "session_sql", body.get("preset") or "custom SELECT", t0, "ok", f"{payload.get('rowCount', 0)} rows")
            return JSONResponse(payload)
        except Exception as exc:
            _end_op(seq, "session_sql", "read-only SQL", t0, "error", str(exc))
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_prefs_get_ep(request):
        user_key = request.query_params.get("userKey") or request.headers.get("x-exo-user-key") or ""
        try:
            return JSONResponse(session_dbos.get_user_preferences(user_key))
        except Exception as exc:
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_prefs_put_ep(request):
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError("JSON object required")
            return JSONResponse(
                session_dbos.set_user_preference(
                    str(body.get("userKey") or ""),
                    str(body.get("prefKey") or ""),
                    body.get("prefValue"),
                )
            )
        except Exception as exc:
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_open_questions_get_ep(request):
        q = request.query_params
        h = request.headers
        try:
            return JSONResponse(
                session_dbos.list_open_questions(
                    repo_id=q.get("repoId") or h.get("x-exo-repo-id"),
                    branch=q.get("branch") or h.get("x-exo-branch"),
                    visibility=q.get("visibility") or "all",
                    github_login=q.get("githubLogin") or h.get("x-exo-github-login"),
                    author_email=q.get("authorEmail") or h.get("x-exo-author-email"),
                    include_resolved=str(q.get("includeResolved") or "").lower() in ("1", "true", "yes"),
                )
            )
        except Exception as exc:
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_open_questions_resolve_ep(request):
        seq, t0 = _begin_op("session_resolve_question", "open-questions")
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError("JSON object required")
            payload = session_dbos.resolve_open_question(
                parent_event_id=str(body.get("parentEventId") or ""),
                question=str(body.get("question") or ""),
                answer=str(body.get("answer") or ""),
                doc_path=str(body.get("docPath") or ""),
                repo_id=body.get("repoId"),
                branch=str(body.get("branch") or "main"),
                visibility=str(body.get("visibility") or "shared"),
                github_login=str(body.get("githubLogin") or ""),
                author_email=str(body.get("authorEmail") or ""),
                update_workflow=bool(body.get("updateWorkflow", True)),
            )
            _end_op(seq, "session_resolve_question", payload.get("questionKey", ""), t0, "ok", "resolved")
            return JSONResponse(payload)
        except Exception as exc:
            _end_op(seq, "session_resolve_question", "open-questions", t0, "error", str(exc))
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    async def session_append_meta_ep(request):
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError("JSON object required")
            return JSONResponse(
                session_dbos.append_event_metadata(
                    str(body.get("eventId") or ""),
                    body.get("metadata") if isinstance(body.get("metadata"), dict) else {},
                )
            )
        except Exception as exc:
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    starlette_app = Starlette(
        lifespan=lifespan,
        routes=[
            Route("/health", endpoint=health, methods=["GET"]),
            Route("/volumes", endpoint=volumes, methods=["GET"]),
            Route("/activity", endpoint=activity, methods=["GET"]),
            Route("/graph", endpoint=graph, methods=["GET"]),
            Route("/sync", endpoint=sync_endpoint, methods=["POST"]),
            Route("/session/status", endpoint=session_status_ep, methods=["GET"]),
            Route("/session/context", endpoint=session_context_ep, methods=["GET"]),
            Route("/session/events", endpoint=session_events_get_ep, methods=["GET"]),
            Route("/session/events", endpoint=session_events_post_ep, methods=["POST"]),
            Route("/session/events/append-metadata", endpoint=session_append_meta_ep, methods=["POST"]),
            Route("/session/sql", endpoint=session_sql_ep, methods=["POST"]),
            Route("/session/preferences", endpoint=session_prefs_get_ep, methods=["GET"]),
            Route("/session/preferences", endpoint=session_prefs_put_ep, methods=["PUT"]),
            Route("/session/open-questions", endpoint=session_open_questions_get_ep, methods=["GET"]),
            Route("/session/open-questions/resolve", endpoint=session_open_questions_resolve_ep, methods=["POST"]),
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
    try:
        dbos_info = session_dbos.ensure_initialized()
        logger.info("DBOS Session Stream initialized: %s", dbos_info)
    except Exception as exc:
        logger.warning("DBOS Session Stream startup warning: %s", exc)
    watcher = threading.Thread(target=_doc_watch_loop, daemon=True)
    watcher.start()
    reaper = threading.Thread(target=_idle_reap_loop, daemon=True)
    reaper.start()
    logger.info(
        "LadybugDB + DBOS MCP server ready (/mcp + /sse + /session/* + /volumes) on %s",
        DB_PATH,
    )
    uvicorn.run(build_starlette_app(), host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()

