#!/usr/bin/env python3
"""Dual-engine DBOS durable session stream for Excalidraw-rs & ExoFactory.

Fixes ExoNovel's DBOS limitations:
1. Real @DBOS.workflow() / @DBOS.step() durability on BOTH SQLite (default) and PostgreSQL (DBOS_DATABASE_URL).
2. Repository, branch, author, and two-layer visibility ('shared' | 'personal') isolation.
3. Materialized metadata-aware full-text search with BM25 (SQLite FTS5) or ts_rank (Postgres).
4. DB-backed event_id idempotency (no volatile in-memory Set caches) and cursor pagination (before_id).
5. Strict read-only SQL validation executed inside SQLite mode=ro / PRAGMA query_only or PG READ ONLY.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import logging
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

try:
    from dbos import DBOS, DBOSConfig, SetWorkflowID  # type: ignore

    HAS_DBOS_SDK = True
except Exception:
    DBOS = None  # type: ignore
    DBOSConfig = None  # type: ignore
    SetWorkflowID = None  # type: ignore
    HAS_DBOS_SDK = False

try:
    import psycopg  # type: ignore
    from psycopg.rows import dict_row  # type: ignore

    HAS_PSYCOPG = True
except Exception:
    psycopg = None  # type: ignore
    dict_row = None  # type: ignore
    HAS_PSYCOPG = False

logger = logging.getLogger("exofactory.session_dbos")

CACHE_DIR = Path(os.environ.get("FACTORY_CACHE_DIR", "/root/.factory-cache"))
DBOS_DIR = Path(os.environ.get("EXOFACTORY_DBOS_DIR", str(CACHE_DIR / "dbos")))
SQLITE_DB_PATH = Path(
    os.environ.get("EXOFACTORY_SESSION_SQLITE", str(DBOS_DIR / "dbos-session.sqlite"))
)
DBOS_SYS_SQLITE_PATH = Path(
    os.environ.get("EXOFACTORY_DBOS_SYS_SQLITE", str(DBOS_DIR / "dbos-system.sqlite"))
)
DEFAULT_REPO_ID = os.environ.get("FACTORY_DEFAULT_REPO_ID", "excalidraw-rs")
DBOS_DATABASE_URL = (os.environ.get("DBOS_DATABASE_URL") or "").strip()

ALLOWED_VISIBILITIES = ("shared", "personal")
ALLOWED_ACTION_TYPES = (
    "turn",
    "decision",
    "compaction",
    "git_commit",
    "git_push",
    "ci_run",
    "doc_save",
    "doc_status",
    "tool_upgrade",
    "note",
)

SQL_FORBIDDEN_KEYWORDS = re.compile(
    r"\b(?:INSERT|UPDATE|DELETE|MERGE|UPSERT|REPLACE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|"
    r"COPY|VACUUM|REINDEX|CLUSTER|ANALYZE|LOCK|CALL|DO|EXECUTE|PREPARE|DEALLOCATE|BEGIN|"
    r"COMMIT|ROLLBACK|SAVEPOINT|SET|SHOW|RESET|LISTEN|NOTIFY|UNLISTEN|DISCARD|COMMENT|"
    r"ATTACH|DETACH|PRAGMA)\b",
    re.IGNORECASE,
)
SQL_FORBIDDEN_FUNCTIONS = re.compile(
    r"\b(?:pg_sleep|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|"
    r"pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|"
    r"dblink|dblink_exec|load_extension|sqlite_master_write|fts5_source_id|eval|writefile|"
    r"readfile)\s*\(",
    re.IGNORECASE,
)

PRESET_SQL_QUERIES: dict[str, str] = {
    "recent_events": (
        "SELECT id, created_at, repo_id, visibility, branch, "
        "COALESCE(NULLIF(github_login, ''), author_email) AS author, "
        "action_type, title, status "
        "FROM session_events ORDER BY id DESC LIMIT 25"
    ),
    "by_action_type": (
        "SELECT action_type, visibility, COUNT(*) AS event_count, MAX(created_at) AS latest_at "
        "FROM session_events GROUP BY action_type, visibility ORDER BY event_count DESC"
    ),
    "by_author": (
        "SELECT COALESCE(NULLIF(github_login, ''), author_email) AS author, visibility, "
        "COUNT(*) AS turns, MAX(created_at) AS last_active "
        "FROM session_events GROUP BY author, visibility ORDER BY turns DESC"
    ),
    "recent_decisions": (
        "SELECT id, created_at, repo_id, "
        "COALESCE(NULLIF(github_login, ''), author_email) AS author, "
        "title, summary FROM session_events "
        "WHERE action_type IN ('decision', 'turn', 'doc_status') "
        "ORDER BY id DESC LIMIT 20"
    ),
}

_init_lock = threading.RLock()
_schema_ready = False
_dbos_launched = False
_dbos_mode = "uninitialized"
_dbos_error: str | None = None


def _iso_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def _clean_text(value: Any, max_len: int = 16000) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if len(text) > max_len:
        return text[:max_len]
    return text


def _normalize_repo(raw: str | None) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", (raw or "").strip()).strip(".-").lower()
    return cleaned[:80] or DEFAULT_REPO_ID


def _normalize_branch(raw: str | None) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._/-]+", "-", (raw or "").strip()).strip(".-")
    return cleaned[:100] or "main"


def _normalize_visibility(raw: str | None) -> str:
    val = (raw or "").strip().lower()
    if val in ("personal", "overlay", "private"):
        return "personal"
    return "shared"


def _normalize_files(files: Any) -> list[str]:
    if not files:
        return []
    if isinstance(files, str):
        try:
            parsed = json.loads(files)
            if isinstance(parsed, list):
                files = parsed
            else:
                files = [part.strip() for part in files.split(",") if part.strip()]
        except Exception:
            files = [part.strip() for part in files.split(",") if part.strip()]
    out: list[str] = []
    seen: set[str] = set()
    for item in files:
        cleaned = _clean_text(item, 260)
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
        if len(out) >= 120:
            break
    return out


def _normalize_metadata(meta: Any) -> dict[str, Any]:
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except Exception:
            meta = {"raw": meta}
    if not isinstance(meta, dict):
        return {}
    clean: dict[str, Any] = {}
    for k, v in list(meta.items())[:40]:
        key = _clean_text(k, 80)
        if not key:
            continue
        if isinstance(v, (str, int, float, bool)) or v is None:
            clean[key] = _clean_text(v, 4000) if isinstance(v, str) else v
        elif isinstance(v, list):
            clean[key] = [_clean_text(x, 600) for x in v[:30]]
        elif isinstance(v, dict):
            sub = {}
            for sk, sv in list(v.items())[:20]:
                sub[_clean_text(sk, 80)] = _clean_text(sv, 1000)
            clean[key] = sub
    return clean


def _build_metadata_search_text(meta: dict[str, Any]) -> str:
    parts: list[str] = []
    priority_keys = (
        "userPrompt",
        "assistantSummary",
        "decisions",
        "openQuestions",
        "notes",
        "commitSha",
        "workflowName",
        "conclusion",
        "docPath",
    )
    for key in priority_keys:
        val = meta.get(key)
        if isinstance(val, str) and val.strip():
            parts.append(val.strip())
        elif isinstance(val, list):
            parts.extend(str(item).strip() for item in val if str(item).strip())
    for key, val in meta.items():
        if key in priority_keys:
            continue
        if isinstance(val, str) and val.strip():
            parts.append(val.strip())
        elif isinstance(val, list):
            parts.extend(str(item).strip() for item in val[:10] if str(item).strip())
    return "\n".join(parts)[:16000]


def _compute_deterministic_ids(payload: dict[str, Any]) -> tuple[str, str]:
    explicit_event_id = _clean_text(payload.get("eventId") or payload.get("event_id"), 120)
    if explicit_event_id:
        wf_id = f"exofactory-ev-{hashlib.sha256(explicit_event_id.encode('utf-8')).hexdigest()[:24]}"
        return explicit_event_id, wf_id
    seed = json.dumps(
        {
            "repo_id": payload["repo_id"],
            "branch": payload["branch"],
            "visibility": payload["visibility"],
            "author_email": payload["author_email"],
            "github_login": payload["github_login"],
            "session_id": payload["session_id"],
            "action_type": payload["action_type"],
            "title": payload["title"],
            "summary": payload["summary"][:600],
            "ts_bucket": payload.get("idempotencyBucket") or "",
        },
        sort_keys=True,
    )
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:24]
    if payload.get("idempotencyBucket"):
        event_id = f"ev-{digest}"
    else:
        ts_hex = format(int(time.time() * 1000), "x")
        event_id = f"ev-{ts_hex}-{digest[:12]}"
    return event_id, f"exofactory-{event_id}"


def _connect_sqlite(*, read_only: bool = False) -> sqlite3.Connection:
    if read_only:
        uri = f"file:{urllib.parse.quote(str(SQLITE_DB_PATH.resolve()))}?mode=ro"
        conn = sqlite3.connect(uri, uri=True, timeout=5.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only = ON;")
        conn.execute("PRAGMA busy_timeout = 5000;")
        return conn
    SQLITE_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(SQLITE_DB_PATH), timeout=5.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


def _init_sqlite_schema() -> None:
    with _connect_sqlite(read_only=False) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS session_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT NOT NULL UNIQUE,
                workflow_id TEXT,
                repo_id TEXT NOT NULL,
                branch TEXT NOT NULL DEFAULT 'main',
                visibility TEXT NOT NULL DEFAULT 'shared',
                author_email TEXT NOT NULL,
                github_login TEXT NOT NULL DEFAULT '',
                session_id TEXT NOT NULL DEFAULT '',
                action_type TEXT NOT NULL DEFAULT 'turn',
                title TEXT NOT NULL,
                summary TEXT NOT NULL,
                files_changed TEXT NOT NULL DEFAULT '[]',
                files_text TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'ok',
                metadata TEXT NOT NULL DEFAULT '{}',
                metadata_search_text TEXT NOT NULL DEFAULT '',
                durable_via_dbos INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_session_events_scope
                ON session_events(repo_id, visibility, branch, id DESC);
            CREATE INDEX IF NOT EXISTS idx_session_events_author
                ON session_events(github_login, author_email, id DESC);
            CREATE INDEX IF NOT EXISTS idx_session_events_action
                ON session_events(action_type, id DESC);

            CREATE VIRTUAL TABLE IF NOT EXISTS session_events_fts USING fts5(
                title,
                summary,
                author_email,
                github_login,
                repo_id,
                branch,
                action_type,
                files_text,
                metadata_search_text,
                content='session_events',
                content_rowid='id',
                tokenize='porter unicode61'
            );

            CREATE TRIGGER IF NOT EXISTS session_events_ai AFTER INSERT ON session_events BEGIN
                INSERT INTO session_events_fts(
                    rowid, title, summary, author_email, github_login, repo_id, branch,
                    action_type, files_text, metadata_search_text
                ) VALUES (
                    new.id, new.title, new.summary, new.author_email, new.github_login,
                    new.repo_id, new.branch, new.action_type, new.files_text, new.metadata_search_text
                );
            END;

            CREATE TRIGGER IF NOT EXISTS session_events_ad AFTER DELETE ON session_events BEGIN
                INSERT INTO session_events_fts(
                    session_events_fts, rowid, title, summary, author_email, github_login, repo_id,
                    branch, action_type, files_text, metadata_search_text
                ) VALUES (
                    'delete', old.id, old.title, old.summary, old.author_email, old.github_login,
                    old.repo_id, old.branch, old.action_type, old.files_text, old.metadata_search_text
                );
            END;

            CREATE TRIGGER IF NOT EXISTS session_events_au AFTER UPDATE ON session_events BEGIN
                INSERT INTO session_events_fts(
                    session_events_fts, rowid, title, summary, author_email, github_login, repo_id,
                    branch, action_type, files_text, metadata_search_text
                ) VALUES (
                    'delete', old.id, old.title, old.summary, old.author_email, old.github_login,
                    old.repo_id, old.branch, old.action_type, old.files_text, old.metadata_search_text
                );
                INSERT INTO session_events_fts(
                    rowid, title, summary, author_email, github_login, repo_id, branch,
                    action_type, files_text, metadata_search_text
                ) VALUES (
                    new.id, new.title, new.summary, new.author_email, new.github_login,
                    new.repo_id, new.branch, new.action_type, new.files_text, new.metadata_search_text
                );
            END;
            """
        )
        conn.commit()


def _init_postgres_schema(pg_url: str) -> None:
    if not HAS_PSYCOPG:
        raise RuntimeError("psycopg package not installed")
    with psycopg.connect(pg_url, connect_timeout=4) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS session_events (
                    id BIGSERIAL PRIMARY KEY,
                    event_id TEXT NOT NULL UNIQUE,
                    workflow_id TEXT,
                    repo_id TEXT NOT NULL,
                    branch TEXT NOT NULL DEFAULT 'main',
                    visibility TEXT NOT NULL DEFAULT 'shared',
                    author_email TEXT NOT NULL,
                    github_login TEXT NOT NULL DEFAULT '',
                    session_id TEXT NOT NULL DEFAULT '',
                    action_type TEXT NOT NULL DEFAULT 'turn',
                    title TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    files_changed JSONB NOT NULL DEFAULT '[]'::jsonb,
                    files_text TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'ok',
                    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
                    metadata_search_text TEXT NOT NULL DEFAULT '',
                    durable_via_dbos BOOLEAN NOT NULL DEFAULT FALSE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    search_tsv TSVECTOR GENERATED ALWAYS AS (
                        setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                        setweight(to_tsvector('english', coalesce(summary, '')), 'B') ||
                        setweight(to_tsvector('english', coalesce(metadata_search_text, '')), 'B') ||
                        setweight(to_tsvector('english', coalesce(files_text, '') || ' ' || coalesce(author_email, '') || ' ' || coalesce(github_login, '')), 'C')
                    ) STORED
                );
                CREATE INDEX IF NOT EXISTS idx_pg_session_events_scope
                    ON session_events(repo_id, visibility, branch, id DESC);
                CREATE INDEX IF NOT EXISTS idx_pg_session_events_tsv
                    ON session_events USING GIN (search_tsv);
                """
            )
        conn.commit()


def _persist_sqlite_event(record: dict[str, Any]) -> dict[str, Any]:
    with _connect_sqlite(read_only=False) as conn:
        conn.execute(
            """
            INSERT INTO session_events (
                event_id, workflow_id, repo_id, branch, visibility, author_email, github_login,
                session_id, action_type, title, summary, files_changed, files_text,
                status, metadata, metadata_search_text, durable_via_dbos, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(event_id) DO UPDATE SET
                workflow_id = excluded.workflow_id,
                title = excluded.title,
                summary = excluded.summary,
                files_changed = excluded.files_changed,
                files_text = excluded.files_text,
                status = excluded.status,
                metadata = excluded.metadata,
                metadata_search_text = excluded.metadata_search_text,
                durable_via_dbos = excluded.durable_via_dbos
            """,
            (
                record["event_id"],
                record["workflow_id"],
                record["repo_id"],
                record["branch"],
                record["visibility"],
                record["author_email"],
                record["github_login"],
                record["session_id"],
                record["action_type"],
                record["title"],
                record["summary"],
                json.dumps(record["files_changed"]),
                record["files_text"],
                record["status"],
                json.dumps(record["metadata"]),
                record["metadata_search_text"],
                1 if record["durable_via_dbos"] else 0,
                record["created_at"],
            ),
        )
        row = conn.execute(
            "SELECT * FROM session_events WHERE event_id = ?",
            (record["event_id"],),
        ).fetchone()
        conn.commit()
    return _row_to_event(dict(row)) if row else record


def _persist_postgres_event(pg_url: str, record: dict[str, Any]) -> dict[str, Any]:
    with psycopg.connect(pg_url, connect_timeout=4, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO session_events (
                    event_id, workflow_id, repo_id, branch, visibility, author_email, github_login,
                    session_id, action_type, title, summary, files_changed, files_text,
                    status, metadata, metadata_search_text, durable_via_dbos, created_at
                ) VALUES (
                    %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s::jsonb, %s, %s, %s::timestamptz
                )
                ON CONFLICT(event_id) DO UPDATE SET
                    workflow_id = EXCLUDED.workflow_id,
                    title = EXCLUDED.title,
                    summary = EXCLUDED.summary,
                    files_changed = EXCLUDED.files_changed,
                    files_text = EXCLUDED.files_text,
                    status = EXCLUDED.status,
                    metadata = EXCLUDED.metadata,
                    metadata_search_text = EXCLUDED.metadata_search_text,
                    durable_via_dbos = EXCLUDED.durable_via_dbos
                RETURNING *
                """,
                (
                    record["event_id"],
                    record["workflow_id"],
                    record["repo_id"],
                    record["branch"],
                    record["visibility"],
                    record["author_email"],
                    record["github_login"],
                    record["session_id"],
                    record["action_type"],
                    record["title"],
                    record["summary"],
                    json.dumps(record["files_changed"]),
                    record["files_text"],
                    record["status"],
                    json.dumps(record["metadata"]),
                    record["metadata_search_text"],
                    bool(record["durable_via_dbos"]),
                    record["created_at"],
                ),
            )
            row = cur.fetchone()
        conn.commit()
    return _row_to_event(dict(row)) if row else record


if HAS_DBOS_SDK:

    @DBOS.step()
    def _dbos_write_event_step(record: dict[str, Any]) -> dict[str, Any]:
        record_with_flag = {**record, "durable_via_dbos": True}
        if _dbos_mode == "postgres" and DBOS_DATABASE_URL and HAS_PSYCOPG:
            try:
                return _persist_postgres_event(DBOS_DATABASE_URL, record_with_flag)
            except Exception as exc:
                logger.warning("Postgres DBOS write failed, spilling over to SQLite: %s", exc)
        return _persist_sqlite_event(record_with_flag)

    @DBOS.workflow()
    def _dbos_record_event_workflow(record: dict[str, Any]) -> dict[str, Any]:
        return _dbos_write_event_step(record)

else:

    def _dbos_record_event_workflow(record: dict[str, Any]) -> dict[str, Any]:
        return _persist_sqlite_event({**record, "durable_via_dbos": False})


def ensure_initialized() -> dict[str, Any]:
    global _schema_ready, _dbos_launched, _dbos_mode, _dbos_error
    with _init_lock:
        if not _schema_ready:
            _init_sqlite_schema()
            if DBOS_DATABASE_URL and HAS_PSYCOPG:
                try:
                    _init_postgres_schema(DBOS_DATABASE_URL)
                    _dbos_mode = "postgres"
                except Exception as exc:
                    _dbos_mode = "sqlite"
                    _dbos_error = f"Postgres unreachable ({exc}); using durable SQLite"
            else:
                _dbos_mode = "sqlite"
            _schema_ready = True

        if HAS_DBOS_SDK and not _dbos_launched:
            try:
                if _dbos_mode == "postgres" and DBOS_DATABASE_URL:
                    sys_url = DBOS_DATABASE_URL
                else:
                    DBOS_SYS_SQLITE_PATH.parent.mkdir(parents=True, exist_ok=True)
                    sys_url = f"sqlite:///{DBOS_SYS_SQLITE_PATH.resolve()}"
                cfg: DBOSConfig = {
                    "name": "exofactory-session-stream",
                    "application_version": "1.0.0",
                    "system_database_url": sys_url,
                }
                DBOS(config=cfg)
                DBOS.launch()
                _dbos_launched = True
            except Exception as exc:
                _dbos_error = f"DBOS runtime init deferred: {exc}"
                logger.warning("DBOS.launch() fallback: %s", exc)

    return {
        "engine": _dbos_mode,
        "dbosSdkActive": bool(HAS_DBOS_SDK and _dbos_launched),
        "dbosSdkInstalled": bool(HAS_DBOS_SDK),
        "sqlitePath": str(SQLITE_DB_PATH),
        "error": _dbos_error,
    }


def _row_to_event(row: dict[str, Any]) -> dict[str, Any]:
    files_raw = row.get("files_changed")
    if isinstance(files_raw, str):
        try:
            files = json.loads(files_raw)
        except Exception:
            files = []
    elif isinstance(files_raw, list):
        files = files_raw
    else:
        files = []

    meta_raw = row.get("metadata")
    if isinstance(meta_raw, str):
        try:
            metadata = json.loads(meta_raw)
        except Exception:
            metadata = {}
    elif isinstance(meta_raw, dict):
        metadata = meta_raw
    else:
        metadata = {}

    created_val = row.get("created_at")
    if isinstance(created_val, datetime.datetime):
        created_iso = created_val.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    else:
        created_iso = str(created_val or "")

    return {
        "id": int(row["id"]) if row.get("id") is not None else 0,
        "eventId": str(row.get("event_id") or ""),
        "workflowId": str(row.get("workflow_id") or ""),
        "repoId": str(row.get("repo_id") or DEFAULT_REPO_ID),
        "branch": str(row.get("branch") or "main"),
        "visibility": "personal" if str(row.get("visibility")) == "personal" else "shared",
        "authorEmail": str(row.get("author_email") or ""),
        "githubLogin": str(row.get("github_login") or ""),
        "sessionId": str(row.get("session_id") or ""),
        "actionType": str(row.get("action_type") or "turn"),
        "title": str(row.get("title") or ""),
        "summary": str(row.get("summary") or ""),
        "filesChanged": files,
        "status": str(row.get("status") or "ok"),
        "metadata": metadata,
        "durableViaDbos": bool(row.get("durable_via_dbos")),
        "createdAt": created_iso,
        "score": float(row["score"]) if row.get("score") is not None else None,
    }


def record_session_event(payload: dict[str, Any]) -> dict[str, Any]:
    info = ensure_initialized()
    repo_id = _normalize_repo(payload.get("repoId") or payload.get("repo_id"))
    branch = _normalize_branch(payload.get("branch"))
    visibility = _normalize_visibility(payload.get("visibility") or payload.get("layer"))
    github_login = _clean_text(payload.get("githubLogin") or payload.get("github_login"), 80)
    author_email = _clean_text(payload.get("authorEmail") or payload.get("author_email"), 160)
    if not author_email:
        author_email = f"{github_login}@users.noreply.github.com" if github_login else "operator@exosystems.net"
    session_id = _clean_text(payload.get("sessionId") or payload.get("session_id"), 120) or "live-session"
    action_type = _clean_text(payload.get("actionType") or payload.get("action_type"), 48).lower() or "turn"
    if action_type not in ALLOWED_ACTION_TYPES:
        action_type = "note"
    title = _clean_text(payload.get("title"), 240)
    summary = _clean_text(payload.get("summary"), 16000)
    if not title:
        raise ValueError("title is required")
    if not summary:
        summary = title

    files_changed = _normalize_files(payload.get("filesChanged") or payload.get("files_changed"))
    metadata = _normalize_metadata(payload.get("metadata"))
    metadata_search_text = _build_metadata_search_text(metadata)
    status = _clean_text(payload.get("status"), 32) or "ok"

    base_record = {
        "repo_id": repo_id,
        "branch": branch,
        "visibility": visibility,
        "author_email": author_email,
        "github_login": github_login,
        "session_id": session_id,
        "action_type": action_type,
        "title": title,
        "summary": summary,
        "files_changed": files_changed,
        "files_text": " ".join(files_changed),
        "status": status,
        "metadata": metadata,
        "metadata_search_text": metadata_search_text,
        "created_at": _clean_text(payload.get("createdAt"), 64) or _iso_now(),
        "idempotencyBucket": _clean_text(payload.get("idempotencyBucket"), 120),
    }
    event_id, workflow_id = _compute_deterministic_ids(
        {**payload, **base_record}
    )
    record = {
        **base_record,
        "event_id": event_id,
        "workflow_id": workflow_id,
        "durable_via_dbos": info["dbosSdkActive"],
    }

    if info["dbosSdkActive"] and SetWorkflowID is not None:
        with SetWorkflowID(workflow_id):
            saved = _dbos_record_event_workflow(record)
    else:
        if _dbos_mode == "postgres" and DBOS_DATABASE_URL and HAS_PSYCOPG:
            try:
                saved = _persist_postgres_event(DBOS_DATABASE_URL, record)
            except Exception:
                saved = _persist_sqlite_event(record)
        else:
            saved = _persist_sqlite_event(record)
    return saved


def _build_visibility_clause(
    visibility: str | None,
    github_login: str | None,
    author_email: str | None,
    *,
    pg: bool = False,
) -> tuple[str, list[Any]]:
    vis = (visibility or "all").strip().lower()
    login = _clean_text(github_login, 80)
    email = _clean_text(author_email, 160)
    ph = "%s" if pg else "?"
    if vis == "shared":
        return f"visibility = {ph}", ["shared"]
    if vis == "personal":
        if login and email:
            return f"visibility = 'personal' AND (github_login = {ph} OR author_email = {ph})", [login, email]
        if login:
            return f"visibility = 'personal' AND github_login = {ph}", [login]
        if email:
            return f"visibility = 'personal' AND author_email = {ph}", [email]
        return "visibility = 'personal'", []
    # Default 'all': shared events + current user's personal events (or all if operator/unspecified)
    if login and email:
        return f"(visibility = 'shared' OR (visibility = 'personal' AND (github_login = {ph} OR author_email = {ph})))", [login, email]
    if login:
        return f"(visibility = 'shared' OR (visibility = 'personal' AND github_login = {ph}))", [login]
    if email:
        return f"(visibility = 'shared' OR (visibility = 'personal' AND author_email = {ph}))", [email]
    return "1=1", []


def list_session_events(
    *,
    repo_id: str | None = None,
    visibility: str | None = "all",
    branch: str | None = None,
    action_type: str | None = None,
    author: str | None = None,
    github_login: str | None = None,
    author_email: str | None = None,
    query: str | None = None,
    before_id: int | None = None,
    limit: int = 40,
) -> dict[str, Any]:
    info = ensure_initialized()
    capped_limit = max(1, min(200, int(limit or 40)))
    clean_query = _clean_text(query, 300)

    if _dbos_mode == "postgres" and DBOS_DATABASE_URL and HAS_PSYCOPG:
        try:
            return _list_postgres_events(
                info=info,
                repo_id=repo_id,
                visibility=visibility,
                branch=branch,
                action_type=action_type,
                author=author,
                github_login=github_login,
                author_email=author_email,
                query=clean_query,
                before_id=before_id,
                limit=capped_limit,
            )
        except Exception as exc:
            logger.warning("Postgres query failed, reading SQLite fallback: %s", exc)

    where_parts: list[str] = []
    params: list[Any] = []

    if repo_id:
        where_parts.append("s.repo_id = ?")
        params.append(_normalize_repo(repo_id))
    if branch:
        where_parts.append("s.branch = ?")
        params.append(_normalize_branch(branch))
    if action_type and action_type != "all":
        where_parts.append("s.action_type = ?")
        params.append(_clean_text(action_type, 48).lower())
    if author:
        clean_author = _clean_text(author, 160)
        where_parts.append("(s.github_login = ? OR s.author_email = ?)")
        params.extend([clean_author, clean_author])

    vis_sql, vis_params = _build_visibility_clause(visibility, github_login, author_email, pg=False)
    where_parts.append(vis_sql.replace("visibility", "s.visibility").replace("github_login", "s.github_login").replace("author_email", "s.author_email"))
    params.extend(vis_params)

    if before_id is not None and before_id > 0:
        where_parts.append("s.id < ?")
        params.append(int(before_id))

    where_sql = " AND ".join(where_parts) if where_parts else "1=1"

    with _connect_sqlite(read_only=True) as conn:
        if clean_query:
            # Convert plain terms safely into FTS5 query
            tokens = [re.sub(r"[^a-zA-Z0-9_.-]+", "", t) for t in clean_query.split()]
            tokens = [f'"{t}"*' for t in tokens if t]
            if tokens:
                fts_q = " AND ".join(tokens[:12])
                rows = conn.execute(
                    f"""
                    SELECT s.*, (-bm25(session_events_fts)) AS score
                    FROM session_events_fts
                    JOIN session_events s ON s.id = session_events_fts.rowid
                    WHERE session_events_fts MATCH ? AND {where_sql}
                    ORDER BY score DESC, s.id DESC
                    LIMIT ?
                    """,
                    [fts_q, *params, capped_limit],
                ).fetchall()
            else:
                rows = []
        else:
            rows = conn.execute(
                f"SELECT s.*, NULL AS score FROM session_events s WHERE {where_sql} ORDER BY s.id DESC LIMIT ?",
                [*params, capped_limit],
            ).fetchall()

        events = [_row_to_event(dict(r)) for r in rows]
        next_cursor = events[-1]["id"] if len(events) == capped_limit else None
        return {
            "ok": True,
            "events": events,
            "nextBeforeId": next_cursor,
            **info,
        }


def _list_postgres_events(**kw: Any) -> dict[str, Any]:
    info = kw["info"]
    where_parts: list[str] = []
    params: list[Any] = []
    if kw["repo_id"]:
        where_parts.append("repo_id = %s")
        params.append(_normalize_repo(kw["repo_id"]))
    if kw["branch"]:
        where_parts.append("branch = %s")
        params.append(_normalize_branch(kw["branch"]))
    if kw["action_type"] and kw["action_type"] != "all":
        where_parts.append("action_type = %s")
        params.append(_clean_text(kw["action_type"], 48).lower())
    if kw["author"]:
        clean_author = _clean_text(kw["author"], 160)
        where_parts.append("(github_login = %s OR author_email = %s)")
        params.extend([clean_author, clean_author])

    vis_sql, vis_params = _build_visibility_clause(
        kw["visibility"], kw["github_login"], kw["author_email"], pg=True
    )
    where_parts.append(vis_sql)
    params.extend(vis_params)

    if kw["before_id"] is not None and kw["before_id"] > 0:
        where_parts.append("id < %s")
        params.append(int(kw["before_id"]))

    where_sql = " AND ".join(where_parts) if where_parts else "1=1"
    clean_query = kw["query"]

    with psycopg.connect(DBOS_DATABASE_URL, connect_timeout=4, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            if clean_query:
                cur.execute(
                    f"""
                    SELECT *, ts_rank(search_tsv, websearch_to_tsquery('english', %s)) AS score
                    FROM session_events
                    WHERE search_tsv @@ websearch_to_tsquery('english', %s) AND {where_sql}
                    ORDER BY score DESC, id DESC
                    LIMIT %s
                    """,
                    [clean_query, clean_query, *params, kw["limit"]],
                )
            else:
                cur.execute(
                    f"SELECT *, NULL::float AS score FROM session_events WHERE {where_sql} ORDER BY id DESC LIMIT %s",
                    [*params, kw["limit"]],
                )
            rows = cur.fetchall()

    events = [_row_to_event(dict(r)) for r in rows]
    next_cursor = events[-1]["id"] if len(events) == kw["limit"] else None
    return {"ok": True, "events": events, "nextBeforeId": next_cursor, **info}


def get_session_status(repo_id: str | None = None) -> dict[str, Any]:
    info = ensure_initialized()
    norm_repo = _normalize_repo(repo_id) if repo_id else None
    with _connect_sqlite(read_only=True) as conn:
        if norm_repo:
            row = conn.execute(
                """
                SELECT COUNT(*) AS total,
                       SUM(CASE WHEN visibility = 'shared' THEN 1 ELSE 0 END) AS shared_count,
                       SUM(CASE WHEN visibility = 'personal' THEN 1 ELSE 0 END) AS personal_count,
                       SUM(CASE WHEN durable_via_dbos = 1 THEN 1 ELSE 0 END) AS dbos_count,
                       MAX(created_at) AS latest_at
                FROM session_events WHERE repo_id = ?
                """,
                (norm_repo,),
            ).fetchone()
            authors = conn.execute(
                """
                SELECT COALESCE(NULLIF(github_login, ''), author_email) AS author,
                       COUNT(*) AS count, MAX(created_at) AS last_seen
                FROM session_events WHERE repo_id = ?
                GROUP BY author ORDER BY count DESC LIMIT 12
                """,
                (norm_repo,),
            ).fetchall()
        else:
            row = conn.execute(
                """
                SELECT COUNT(*) AS total,
                       SUM(CASE WHEN visibility = 'shared' THEN 1 ELSE 0 END) AS shared_count,
                       SUM(CASE WHEN visibility = 'personal' THEN 1 ELSE 0 END) AS personal_count,
                       SUM(CASE WHEN durable_via_dbos = 1 THEN 1 ELSE 0 END) AS dbos_count,
                       MAX(created_at) AS latest_at
                FROM session_events
                """
            ).fetchone()
            authors = conn.execute(
                """
                SELECT COALESCE(NULLIF(github_login, ''), author_email) AS author,
                       COUNT(*) AS count, MAX(created_at) AS last_seen
                FROM session_events
                GROUP BY author ORDER BY count DESC LIMIT 12
                """
            ).fetchall()

    return {
        "ok": True,
        **info,
        "repoId": norm_repo or "all",
        "totalEvents": int(row["total"] or 0) if row else 0,
        "sharedEvents": int(row["shared_count"] or 0) if row else 0,
        "personalEvents": int(row["personal_count"] or 0) if row else 0,
        "dbosCheckpointedEvents": int(row["dbos_count"] or 0) if row else 0,
        "latestEventAt": row["latest_at"] if row else None,
        "authors": [dict(a) for a in authors],
        "presets": list(PRESET_SQL_QUERIES.keys()),
    }


def get_session_context(
    *,
    repo_id: str | None = None,
    visibility: str | None = "all",
    branch: str | None = None,
    github_login: str | None = None,
    author_email: str | None = None,
    limit: int = 12,
) -> dict[str, Any]:
    recent_res = list_session_events(
        repo_id=repo_id,
        visibility=visibility,
        branch=branch,
        github_login=github_login,
        author_email=author_email,
        limit=limit,
    )
    decisions_res = list_session_events(
        repo_id=repo_id,
        visibility="shared",
        branch=branch,
        action_type="decision",
        limit=8,
    )
    status = get_session_status(repo_id=repo_id)

    open_questions: list[dict[str, str]] = []
    for ev in recent_res["events"]:
        qs = ev.get("metadata", {}).get("openQuestions")
        if isinstance(qs, list):
            for q in qs:
                if str(q).strip():
                    open_questions.append({"eventId": ev["eventId"], "question": str(q).strip(), "createdAt": ev["createdAt"]})
        elif isinstance(qs, str) and qs.strip():
            open_questions.append({"eventId": ev["eventId"], "question": qs.strip(), "createdAt": ev["createdAt"]})

    return {
        "ok": True,
        "status": status,
        "recentEvents": recent_res["events"],
        "recentDecisions": decisions_res["events"],
        "openQuestions": open_questions[:15],
    }


def _strip_sql_comments_and_strings(sql: str) -> tuple[str, list[str]]:
    """Strip SQL comments & single/dollar-quoted string literals to prevent bypasses."""
    out: list[str] = []
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""
        # Line comment --
        if ch == "-" and nxt == "-":
            while i < n and sql[i] != "\n":
                i += 1
            out.append(" ")
            continue
        # Block comment /* ... */
        if ch == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (sql[i] == "*" and sql[i + 1] == "/"):
                i += 1
            i += 2
            out.append(" ")
            continue
        # Single-quoted literal '...'
        if ch == "'":
            i += 1
            while i < n:
                if sql[i] == "'" and i + 1 < n and sql[i + 1] == "'":
                    i += 2
                elif sql[i] == "'":
                    i += 1
                    break
                else:
                    i += 1
            out.append(" '' ")
            continue
        # Postgres dollar-quote $$...$$ or $tag$...$tag$
        if ch == "$":
            m = re.match(r"^\$[a-zA-Z0-9_]*\$", sql[i:])
            if m:
                tag = m.group(0)
                end_idx = sql.find(tag, i + len(tag))
                if end_idx != -1:
                    i = end_idx + len(tag)
                    out.append(" '' ")
                    continue
        out.append(ch)
        i += 1
    stripped = "".join(out).strip()
    return stripped, re.findall(r"\b[a-zA-Z_][a-zA-Z0-9_]*\b", stripped)


def validate_read_only_sql(raw_sql: str) -> str:
    cleaned = raw_sql.strip()
    while cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    if not cleaned:
        raise ValueError("SQL query cannot be empty")
    if len(cleaned) > 4000:
        raise ValueError("SQL query exceeds 4000 character limit")

    stripped, _tokens = _strip_sql_comments_and_strings(cleaned)
    if ";" in stripped:
        raise ValueError("Multiple SQL statements are prohibited")
    if not re.match(r"^(SELECT|WITH)\b", stripped, re.IGNORECASE):
        raise ValueError("Only read-only SELECT or WITH queries are permitted")
    if SQL_FORBIDDEN_KEYWORDS.search(stripped):
        raise ValueError("Query contains forbidden write, DDL, PRAGMA, or transaction keywords")
    if SQL_FORBIDDEN_FUNCTIONS.search(stripped):
        raise ValueError("Query calls a restricted system function")
    if re.search(r"\b(?:INTO\s+OUTFILE|INTO\s+DUMPFILE)\b", stripped, re.IGNORECASE):
        raise ValueError("File export clauses are prohibited")
    return cleaned


def execute_read_only_sql(
    raw_sql: str | None = None,
    *,
    preset: str | None = None,
    limit: int = 100,
) -> dict[str, Any]:
    info = ensure_initialized()
    if preset:
        if preset not in PRESET_SQL_QUERIES:
            raise ValueError(f"Unknown SQL preset: {preset}")
        raw_sql = PRESET_SQL_QUERIES[preset]

    clean_sql = validate_read_only_sql(raw_sql or "")
    row_cap = max(1, min(250, int(limit or 100)))
    t0 = time.monotonic()

    if _dbos_mode == "postgres" and DBOS_DATABASE_URL and HAS_PSYCOPG:
        try:
            with psycopg.connect(DBOS_DATABASE_URL, connect_timeout=4, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute("BEGIN READ ONLY")
                    cur.execute("SET LOCAL statement_timeout = '3000ms'")
                    cur.execute(clean_sql)
                    raw_rows = cur.fetchmany(row_cap + 1)
                    truncated = len(raw_rows) > row_cap
                    rows = [dict(r) for r in raw_rows[:row_cap]]
                    columns = list(rows[0].keys()) if rows else [d.name for d in (cur.description or [])]
                    conn.rollback()
            return {
                "ok": True,
                "engine": "postgres",
                "columns": columns,
                "rows": rows,
                "rowCount": len(rows),
                "truncated": truncated,
                "durationMs": int(round((time.monotonic() - t0) * 1000)),
                "sql": clean_sql,
            }
        except Exception as exc:
            logger.warning("Postgres read-only SQL failed, using SQLite: %s", exc)

    with _connect_sqlite(read_only=True) as conn:
        cur = conn.execute(clean_sql)
        fetched = cur.fetchmany(row_cap + 1)
        truncated = len(fetched) > row_cap
        rows_slice = fetched[:row_cap]
        columns = [d[0] for d in (cur.description or [])]
        rows = [dict(r) for r in rows_slice]
    return {
        "ok": True,
        "engine": info["engine"],
        "columns": columns,
        "rows": rows,
        "rowCount": len(rows),
        "truncated": truncated,
        "durationMs": int(round((time.monotonic() - t0) * 1000)),
        "sql": clean_sql,
    }


def _cli_main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="ExoFactory DBOS durable session stream CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_status = sub.add_parser("status")
    p_status.add_argument("--repo", default=None)

    p_ctx = sub.add_parser("context")
    p_ctx.add_argument("--repo", default=None)
    p_ctx.add_argument("--visibility", default="all")
    p_ctx.add_argument("--branch", default=None)
    p_ctx.add_argument("--login", default=None)
    p_ctx.add_argument("--limit", type=int, default=12)

    p_log = sub.add_parser("log")
    p_log.add_argument("--json-stdin", action="store_true")
    p_log.add_argument("--repo", default=None)
    p_log.add_argument("--visibility", default="all")
    p_log.add_argument("--branch", default=None)
    p_log.add_argument("--login", default=None)
    p_log.add_argument("--author", default=None)
    p_log.add_argument("--action-type", default=None)
    p_log.add_argument("--before-id", type=int, default=None)
    p_log.add_argument("--limit", type=int, default=30)

    p_search = sub.add_parser("search")
    p_search.add_argument("query", nargs="?", default="")
    p_search.add_argument("--json-stdin", action="store_true")
    p_search.add_argument("--repo", default=None)
    p_search.add_argument("--visibility", default="all")
    p_search.add_argument("--branch", default=None)
    p_search.add_argument("--login", default=None)
    p_search.add_argument("--action-type", default=None)
    p_search.add_argument("--limit", type=int, default=20)

    p_rec = sub.add_parser("record")
    p_rec.add_argument("--json-stdin", action="store_true")
    p_rec.add_argument("--repo", default=DEFAULT_REPO_ID)
    p_rec.add_argument("--branch", default="main")
    p_rec.add_argument("--visibility", default="shared", choices=ALLOWED_VISIBILITIES)
    p_rec.add_argument("--author-email", default="")
    p_rec.add_argument("--login", default="")
    p_rec.add_argument("--session-id", default="cli")
    p_rec.add_argument("--action-type", default="turn")
    p_rec.add_argument("--title", default="")
    p_rec.add_argument("--summary", default="")
    p_rec.add_argument("--files", default="[]")
    p_rec.add_argument("--metadata", default="{}")

    p_sql = sub.add_parser("sql")
    p_sql.add_argument("--json-stdin", action="store_true")
    p_sql.add_argument("--query", default=None)
    p_sql.add_argument("--preset", default=None)
    p_sql.add_argument("--limit", type=int, default=100)

    args = parser.parse_args(argv)
    try:
        if args.cmd == "status":
            out = get_session_status(repo_id=args.repo)
        elif args.cmd == "context":
            out = get_session_context(
                repo_id=args.repo,
                visibility=args.visibility,
                branch=args.branch,
                github_login=args.login,
                limit=args.limit,
            )
        elif args.cmd == "log":
            if args.json_stdin:
                q_req = json.loads(sys.stdin.read() or "{}")
                out = list_session_events(
                    repo_id=q_req.get("repoId"),
                    visibility=q_req.get("visibility", "all"),
                    branch=q_req.get("branch"),
                    action_type=q_req.get("actionType"),
                    author=q_req.get("author"),
                    github_login=q_req.get("githubLogin"),
                    author_email=q_req.get("authorEmail"),
                    query=q_req.get("q") or q_req.get("query"),
                    before_id=q_req.get("beforeId"),
                    limit=int(q_req.get("limit") or 40),
                )
            else:
                out = list_session_events(
                    repo_id=args.repo,
                    visibility=args.visibility,
                    branch=args.branch,
                    action_type=args.action_type,
                    author=args.author,
                    github_login=args.login,
                    before_id=args.before_id,
                    limit=args.limit,
                )
        elif args.cmd == "search":
            if args.json_stdin:
                s_req = json.loads(sys.stdin.read() or "{}")
                out = list_session_events(
                    repo_id=s_req.get("repoId"),
                    visibility=s_req.get("visibility", "all"),
                    branch=s_req.get("branch"),
                    action_type=s_req.get("actionType"),
                    github_login=s_req.get("githubLogin"),
                    query=s_req.get("query") or s_req.get("q"),
                    limit=int(s_req.get("limit") or 20),
                )
            else:
                out = list_session_events(
                    repo_id=args.repo,
                    visibility=args.visibility,
                    branch=args.branch,
                    action_type=args.action_type,
                    github_login=args.login,
                    query=args.query,
                    limit=args.limit,
                )
        elif args.cmd == "record":
            if args.json_stdin:
                payload = json.loads(sys.stdin.read() or "{}")
            else:
                if not args.title:
                    raise ValueError("--title or --json-stdin is required")
                payload = {
                    "repoId": args.repo,
                    "branch": args.branch,
                    "visibility": args.visibility,
                    "authorEmail": args.author_email,
                    "githubLogin": args.login,
                    "sessionId": args.session_id,
                    "actionType": args.action_type,
                    "title": args.title,
                    "summary": args.summary or args.title,
                    "filesChanged": args.files,
                    "metadata": args.metadata,
                }
            out = {
                "ok": True,
                "event": record_session_event(payload),
            }
        elif args.cmd == "sql":
            if args.json_stdin:
                sql_req = json.loads(sys.stdin.read() or "{}")
                out = execute_read_only_sql(
                    sql_req.get("query") or sql_req.get("sql"),
                    preset=sql_req.get("preset"),
                    limit=int(sql_req.get("limit") or 100),
                )
            else:
                out = execute_read_only_sql(args.query, preset=args.preset, limit=args.limit)
        else:
            raise ValueError(f"Unknown command: {args.cmd}")

        print(json.dumps(out, indent=2, default=str))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(_cli_main(sys.argv[1:]))
