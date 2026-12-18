#!/usr/bin/env python3
"""Dual-engine DBOS durable session stream for Excalidraw-rs & ExoFactory.

Capabilities:
1. Auto-resolves centralized Neon PostgreSQL via explicit DBOS_DATABASE_URL or NEON_API_KEY
   (isolated to NEON_DATABASE_NAME='exofactory'), with resilient WAL SQLite + FTS5 fallback.
2. Real @DBOS.workflow() / @DBOS.step() durability on BOTH PostgreSQL and SQLite.
3. Repository, branch, author, and two-layer visibility ('shared' | 'personal') isolation.
4. Rule 26 blow-by-blow capture (chat-turn, decision, discussion, work, ci-check, doc-edit, etc.)
   with materialized metadata-aware BM25 (SQLite FTS5) and ts_rank (Postgres TSVECTOR) search.
5. Hardened paginated read-only SQL execution (SELECT/WITH, 200-row pages, PG READ ONLY / SQLite mode=ro).
6. Deterministic OpenCode L/M/S runner (`opencode-run`) that propagates OPENCODE_CONFIG_DIR
   (keeping all 3 MCP servers attached) and checkpoints every run into DBOS.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import logging
import math
import os
import re
import shlex
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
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

FACTORY_HOME = Path(os.environ.get("FACTORY_HOME", os.environ.get("HOME", "/root")))
RUNTIME_DIR = Path(os.environ.get("FACTORY_RUNTIME_DIR", str(FACTORY_HOME / ".factory-runtime")))
CACHE_DIR = Path(os.environ.get("FACTORY_CACHE_DIR", str(FACTORY_HOME / ".factory-cache")))
DBOS_DIR = Path(os.environ.get("EXOFACTORY_DBOS_DIR", str(CACHE_DIR / "dbos")))
SQLITE_DB_PATH = Path(
    os.environ.get("EXOFACTORY_SESSION_SQLITE", str(DBOS_DIR / "dbos-session.sqlite"))
)
DBOS_SYS_SQLITE_PATH = Path(
    os.environ.get("EXOFACTORY_DBOS_SYS_SQLITE", str(DBOS_DIR / "dbos-system.sqlite"))
)
DEFAULT_REPO_ID = os.environ.get("FACTORY_DEFAULT_REPO_ID", "excalidraw-rs")
DEFAULT_NEON_PROJECT_ID = (os.environ.get("NEON_PROJECT_ID") or "").strip()
DEFAULT_NEON_BRANCH_NAME = (os.environ.get("NEON_BRANCH_NAME") or "").strip()
DEFAULT_NEON_DATABASE_NAME = (os.environ.get("NEON_DATABASE_NAME") or "exofactory").strip()
DEFAULT_NEON_ROLE_NAME = (os.environ.get("NEON_ROLE_NAME") or "").strip()
DEFAULT_NEON_QUOTA_SECONDS = 360000.0

ALLOWED_VISIBILITIES = ("shared", "personal")
ALLOWED_ACTION_TYPES = (
    "turn",
    "chat-turn",
    "decision",
    "discussion",
    "work",
    "ci-check",
    "ci_run",
    "doc-edit",
    "doc_save",
    "doc_status",
    "git_commit",
    "git_push",
    "tool-upgrade",
    "tool_upgrade",
    "schema",
    "compaction",
    "note",
)

SQL_FORBIDDEN_KEYWORDS = re.compile(
    r"\b(?:INSERT|UPDATE|DELETE|MERGE|UPSERT|REPLACE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|"
    r"COPY|VACUUM|REINDEX|CLUSTER|ANALYZE|LOCK|CALL|DO|EXECUTE|PREPARE|DEALLOCATE|BEGIN|"
    r"COMMIT|ROLLBACK|SAVEPOINT|SET|SHOW|RESET|LISTEN|NOTIFY|UNLISTEN|DISCARD|COMMENT|"
    r"ATTACH|DETACH|PRAGMA|EXPLAIN)\b",
    re.IGNORECASE,
)
SQL_FORBIDDEN_FUNCTIONS = re.compile(
    r"\b(?:pg_sleep|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|"
    r"pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|"
    r"dblink|dblink_exec|load_extension|sqlite_master_write|fts5_source_id|eval|writefile|"
    r"readfile)\s*\(",
    re.IGNORECASE,
)


def _get_preset_definitions(engine: str) -> list[dict[str, str]]:
    is_pg = engine == "postgres"
    if is_pg:
        chat_sql = (
            "SELECT id,\n"
            "       COALESCE(NULLIF(github_login, ''), author_email) AS author,\n"
            "       action_type,\n"
            "       title,\n"
            "       COALESCE(NULLIF(metadata->>'userPrompt', ''), left(summary, 220)) AS user_prompt,\n"
            "       COALESCE(metadata->>'decisions', '') AS decisions,\n"
            "       COALESCE(metadata->>'openQuestions', '') AS open_questions,\n"
            "       created_at\n"
            "FROM session_events\n"
            "WHERE action_type IN ('chat-turn', 'turn', 'decision', 'discussion')\n"
            "ORDER BY created_at DESC"
        )
        wf_sql = (
            "SELECT workflow_uuid,\n"
            "       name,\n"
            "       status,\n"
            "       executor_id,\n"
            "       application_version,\n"
            "       TO_TIMESTAMP(created_at / 1000.0) AS started_at\n"
            "FROM dbos.workflow_status\n"
            "ORDER BY created_at DESC"
        )
    else:
        chat_sql = (
            "SELECT id,\n"
            "       COALESCE(NULLIF(github_login, ''), author_email) AS author,\n"
            "       action_type,\n"
            "       title,\n"
            "       COALESCE(NULLIF(json_extract(metadata, '$.userPrompt'), ''), substr(summary, 1, 220)) AS user_prompt,\n"
            "       COALESCE(json_extract(metadata, '$.decisions'), '') AS decisions,\n"
            "       COALESCE(json_extract(metadata, '$.openQuestions'), '') AS open_questions,\n"
            "       created_at\n"
            "FROM session_events\n"
            "WHERE action_type IN ('chat-turn', 'turn', 'decision', 'discussion')\n"
            "ORDER BY created_at DESC"
        )
        wf_sql = (
            "SELECT workflow_id AS workflow_uuid,\n"
            "       action_type AS name,\n"
            "       status,\n"
            "       durable_via_dbos,\n"
            "       created_at\n"
            "FROM session_events\n"
            "WHERE COALESCE(workflow_id, '') <> ''\n"
            "ORDER BY id DESC"
        )

    return [
        {
            "id": "recent_events",
            "label": "Recent Session Events",
            "description": "Latest shared and personal session turns, commits, and decisions.",
            "sql": (
                "SELECT id, repo_id, visibility, branch,\n"
                "       COALESCE(NULLIF(github_login, ''), author_email) AS author,\n"
                "       action_type, title, status, workflow_id, created_at\n"
                "FROM session_events\n"
                "ORDER BY created_at DESC"
            ),
        },
        {
            "id": "chat_history",
            "label": "Chat & Decision History",
            "description": "Prompts, decisions, and open questions captured across AI Studio and OpenCode.",
            "sql": chat_sql,
        },
        {
            "id": "by_author",
            "label": "Events by Author",
            "description": "Event counts and most recent activity grouped by contributor and visibility.",
            "sql": (
                "SELECT COALESCE(NULLIF(github_login, ''), author_email) AS author,\n"
                "       visibility,\n"
                "       COUNT(*) AS total_events,\n"
                "       MAX(created_at) AS latest_event_at\n"
                "FROM session_events\n"
                "GROUP BY author, visibility\n"
                "ORDER BY total_events DESC, author ASC"
            ),
        },
        {
            "id": "by_action_type",
            "label": "Action Breakdown",
            "description": "Counts grouped by action type, completion status, and visibility.",
            "sql": (
                "SELECT action_type, status, visibility,\n"
                "       COUNT(*) AS event_count,\n"
                "       MAX(created_at) AS latest_at\n"
                "FROM session_events\n"
                "GROUP BY action_type, status, visibility\n"
                "ORDER BY event_count DESC, action_type ASC"
            ),
        },
        {
            "id": "recent_decisions",
            "label": "Recent Decisions",
            "description": "Captured architectural decisions, discussions, and document status updates.",
            "sql": (
                "SELECT id, repo_id, branch,\n"
                "       COALESCE(NULLIF(github_login, ''), author_email) AS author,\n"
                "       action_type, title, summary, status, created_at\n"
                "FROM session_events\n"
                "WHERE action_type IN ('decision', 'discussion', 'chat-turn', 'turn', 'doc_status', 'doc-edit')\n"
                "ORDER BY created_at DESC"
            ),
        },
        {
            "id": "dbos_workflows",
            "label": "DBOS Workflows",
            "description": "Durable DBOS workflow executions recorded in this environment.",
            "sql": wf_sql,
        },
    ]


_init_lock = threading.RLock()
_schema_ready = False
_dbos_launched = False
_dbos_mode = "uninitialized"
_dbos_error: str | None = None
_resolved_postgres_url: str | None = None
_postgres_attempted = False
_postgres_source = "none"
_postgres_host: str | None = None
_postgres_database: str | None = None
_postgres_node_id: str | None = None


def _read_optional_env_file() -> dict[str, str]:
    vals: dict[str, str] = {}
    candidates = [
        Path(os.environ.get("FACTORY_REMOTE_ENV_FILE", "")),
        Path("/etc/exofactory/env"),
        FACTORY_HOME / ".factory-env",
    ]
    for path in candidates:
        if not str(path) or not path.is_file():
            continue
        try:
            for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
                stripped = line.strip()
                if not stripped or stripped.startswith("#") or "=" not in stripped:
                    continue
                if stripped.startswith("export "):
                    stripped = stripped[7:].strip()
                k, v = stripped.split("=", 1)
                k = k.strip()
                if not k:
                    continue
                try:
                    parsed = shlex.split(v)
                    val = parsed[0] if parsed else ""
                except Exception:
                    val = v.strip().strip("'\"")
                if val and k not in vals:
                    vals[k] = val
        except Exception:
            continue
    return vals


def _get_setting(key: str, default: str = "") -> str:
    val = (os.environ.get(key) or "").strip()
    if val:
        return val
    file_env = _read_optional_env_file()
    return (file_env.get(key) or default).strip()


def _derive_unpooled_pg_url(raw_url: str) -> str:
    trimmed = raw_url.strip()
    if not trimmed:
        return ""
    try:
        parsed = urllib.parse.urlparse(trimmed)
        hostname = parsed.hostname or ""
        if "-pooler." in hostname:
            new_hostname = hostname.replace("-pooler.", ".")
            netloc = parsed.netloc.replace(hostname, new_hostname, 1)
            q_items = [
                (k, v)
                for k, v in urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
                if k.lower() != "pgbouncer"
            ]
            parsed = parsed._replace(netloc=netloc, query=urllib.parse.urlencode(q_items))
            return urllib.parse.urlunparse(parsed)
        return trimmed
    except Exception:
        return trimmed.replace("-pooler.", ".")


def _neon_api_request(method: str, path: str, api_key: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    url = f"https://console.neon.tech/api/v2{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
        "User-Agent": "ExoFactory-SessionDBOS/1.0",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _split_setting_list(raw: str) -> list[str]:
    if not raw.strip():
        return []
    if raw.strip().startswith("["):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [str(x).strip() for x in parsed if str(x).strip()]
        except Exception:
            pass
    out: list[str] = []
    for part in re.split(r"[\s,;]+", raw.strip()):
        cleaned = part.strip()
        if cleaned and cleaned not in out:
            out.append(cleaned)
    return out


def _resolve_pool_coordinator_url(db_name: str) -> tuple[str | None, str | None, str | None]:
    coord_url = _get_setting("EXOSYSTEMS_POOL_COORDINATOR_URL").rstrip("/")
    coord_token = _get_setting("EXOSYSTEMS_POOL_COORDINATOR_TOKEN") or _get_setting("POOL_COORDINATOR_TOKEN")
    if not coord_url or not coord_token:
        return None, None, None
    try:
        qs = urllib.parse.urlencode({"kind": "database", "database": db_name})
        req = urllib.request.Request(
            f"{coord_url}/api/pool/resolve?{qs}",
            headers={
                "Authorization": f"Bearer {coord_token}",
                "Accept": "application/json",
                "User-Agent": "ExoFactory-SessionDBOS/1.0",
            },
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        uri = str(data.get("connectionUri") or "").strip()
        node_id = str(data.get("nodeId") or data.get("entryId") or "").strip() or None
        if uri:
            return _derive_unpooled_pg_url(uri), node_id, None
        return None, None, str(data.get("error") or "Pool coordinator returned no URI")
    except Exception as exc:
        return None, None, f"Pool coordinator lookup skipped: {exc}"


def _resolve_neon_project_uri(
    api_key: str,
    project: dict[str, Any],
    preferred_branch: str,
    db_name: str,
    preferred_role: str,
) -> tuple[str | None, str | None]:
    project_id = str(project.get("id") or "").strip()
    if not project_id:
        return None, "Missing Neon project ID"
    branches_res = _neon_api_request("GET", f"/projects/{urllib.parse.quote(project_id)}/branches", api_key)
    branches = branches_res.get("branches") or []
    chosen = None
    if preferred_branch:
        chosen = next(
            (b for b in branches if str(b.get("name") or "").strip().lower() == preferred_branch.lower()),
            None,
        )
    if chosen is None:
        chosen = (
            next((b for b in branches if str(b.get("name") or "").strip().lower() == "main"), None)
            or next((b for b in branches if b.get("primary")), None)
            or (branches[0] if branches else None)
        )
    if not chosen or not chosen.get("id"):
        return None, f"Neon project {project_id} has no available branch"
    branch_id = str(chosen["id"])

    role_name = preferred_role
    if not role_name:
        roles_res = _neon_api_request(
            "GET",
            f"/projects/{urllib.parse.quote(project_id)}/branches/{urllib.parse.quote(branch_id)}/roles",
            api_key,
        )
        roles = roles_res.get("roles") or []
        role = (
            next((r for r in roles if str(r.get("name") or "") == "neondb_owner"), None)
            or next((r for r in roles if not str(r.get("name") or "").startswith("cloud_")), None)
            or (roles[0] if roles else None)
        )
        role_name = str(role.get("name") or "neondb_owner") if role else "neondb_owner"

    uri_qs = urllib.parse.urlencode(
        {
            "branch_id": branch_id,
            "database_name": db_name,
            "role_name": role_name,
            "pooled": "false",
        }
    )
    uri_path = f"/projects/{urllib.parse.quote(project_id)}/connection_uri?{uri_qs}"
    try:
        uri_res = _neon_api_request("GET", uri_path, api_key)
    except urllib.error.HTTPError as http_err:
        if http_err.code == 404:
            _neon_api_request(
                "POST",
                f"/projects/{urllib.parse.quote(project_id)}/branches/{urllib.parse.quote(branch_id)}/databases",
                api_key,
                {"database": {"name": db_name, "owner_name": role_name}},
            )
            uri_res = _neon_api_request("GET", uri_path, api_key)
        else:
            raise
    uri = str(uri_res.get("uri") or "").strip()
    if not uri:
        return None, f"Neon project {project_id} omitted connection_uri"
    return _derive_unpooled_pg_url(uri), None


def _resolve_neon_api_url() -> tuple[str | None, str | None, str | None]:
    raw_keys: list[str] = []
    for k in _split_setting_list(_get_setting("NEON_API_KEYS")):
        if k not in raw_keys:
            raw_keys.append(k)
    for env_name in ("NEON_API_KEY_BACKUP", "NEON_API_KEY"):
        val = _get_setting(env_name)
        if val and val not in raw_keys:
            raw_keys.append(val)
    if not raw_keys:
        return None, None, None

    explicit_projects = _split_setting_list(_get_setting("NEON_PROJECT_IDS"))
    single_proj = _get_setting("NEON_PROJECT_ID", DEFAULT_NEON_PROJECT_ID)
    if single_proj and single_proj not in explicit_projects:
        explicit_projects.append(single_proj)

    preferred_branch = _get_setting("NEON_BRANCH_NAME", DEFAULT_NEON_BRANCH_NAME)
    db_name = _get_setting("NEON_DATABASE_NAME", DEFAULT_NEON_DATABASE_NAME)
    preferred_role = _get_setting("NEON_ROLE_NAME", DEFAULT_NEON_ROLE_NAME)

    candidates: list[tuple[float, str, dict[str, Any]]] = []
    errors: list[str] = []

    for api_key in raw_keys:
        try:
            proj_res = _neon_api_request("GET", "/projects", api_key)
            projs = proj_res.get("projects") or []
            if explicit_projects:
                filtered = [p for p in projs if str(p.get("id") or "") in explicit_projects]
                if filtered:
                    projs = filtered
            for p in projs:
                pid = str(p.get("id") or "").strip()
                if not pid:
                    continue
                try:
                    detail = _neon_api_request("GET", f"/projects/{urllib.parse.quote(pid)}", api_key).get("project") or p
                except urllib.error.HTTPError as http_err:
                    errors.append(f"{pid}: HTTP {http_err.code}")
                    continue
                used = float(detail.get("compute_time_seconds") or 0.0)
                quota = float(detail.get("compute_time_quota") or DEFAULT_NEON_QUOTA_SECONDS)
                ratio = (used / quota) if quota > 0 else 0.0
                if quota > 0 and used >= quota * 0.98:
                    errors.append(f"{pid}: compute quota exhausted ({used:.0f}/{quota:.0f}s)")
                    continue
                candidates.append((ratio, api_key, detail))
        except Exception as exc:
            errors.append(f"Neon project discovery failed: {exc}")

    candidates.sort(key=lambda item: item[0])
    for _ratio, api_key, detail in candidates:
        pid = str(detail.get("id") or "").strip()
        try:
            uri, err = _resolve_neon_project_uri(api_key, detail, preferred_branch, db_name, preferred_role)
            if uri:
                return uri, f"neon:{pid}", None
            if err:
                errors.append(err)
        except Exception as exc:
            errors.append(f"{pid}: {exc}")

    return None, None, "; ".join(errors) if errors else "No healthy Neon project found"


def _resolve_postgres_url() -> str | None:
    global _resolved_postgres_url, _postgres_attempted, _postgres_source, _postgres_host, _postgres_database, _postgres_node_id, _dbos_error
    with _init_lock:
        if _postgres_attempted:
            return _resolved_postgres_url
        _postgres_attempted = True

        db_name = _get_setting("NEON_DATABASE_NAME", DEFAULT_NEON_DATABASE_NAME)
        direct = _get_setting("DBOS_DATABASE_URL")
        if direct:
            _resolved_postgres_url = _derive_unpooled_pg_url(direct)
            _postgres_source = "dbos_database_url"
            _postgres_node_id = "direct"
        else:
            coord_uri, coord_node, coord_err = _resolve_pool_coordinator_url(db_name)
            if coord_uri:
                _resolved_postgres_url = coord_uri
                _postgres_source = "pool_coordinator"
                _postgres_node_id = coord_node or "pool-coordinator"
            else:
                neon_url, neon_node, neon_err = _resolve_neon_api_url()
                if neon_url:
                    _resolved_postgres_url = neon_url
                    _postgres_source = "neon_api_pool"
                    _postgres_node_id = neon_node
                else:
                    pg_fallback = _get_setting("EXOFACTORY_PG_FALLBACK_URL")
                    if pg_fallback:
                        _resolved_postgres_url = _derive_unpooled_pg_url(pg_fallback)
                        _postgres_source = "pg_fallback"
                        _postgres_node_id = "pg-alibaba-01"
                    else:
                        errs = [e for e in (coord_err, neon_err) if e]
                        if errs:
                            _dbos_error = " | ".join(errs)
                        _resolved_postgres_url = None
                        _postgres_source = "none"
                        _postgres_node_id = None

        if _resolved_postgres_url:
            try:
                parsed = urllib.parse.urlparse(_resolved_postgres_url)
                _postgres_host = parsed.hostname
                _postgres_database = (parsed.pathname or "").lstrip("/") or None
            except Exception:
                pass
        return _resolved_postgres_url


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
        cleaned = _clean_text(item, 512)
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
    return out


def _normalize_metadata_value(val: Any) -> Any:
    if isinstance(val, (str, int, float, bool)) or val is None:
        return _clean_text(val, 16000) if isinstance(val, str) else val
    if isinstance(val, list):
        return [_normalize_metadata_value(x) for x in val]
    if isinstance(val, dict):
        return {
            _clean_text(sk, 120): _normalize_metadata_value(sv)
            for sk, sv in val.items()
            if _clean_text(sk, 120)
        }
    return _clean_text(val, 4000)


def _normalize_metadata(meta: Any) -> dict[str, Any]:
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except Exception:
            meta = {"raw": meta}
    if not isinstance(meta, dict):
        return {}
    clean: dict[str, Any] = {}
    for k, v in meta.items():
        key = _clean_text(k, 120)
        if not key:
            continue
        clean[key] = _normalize_metadata_value(v)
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
        "model",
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
            parts.extend(str(item).strip() for item in val if str(item).strip())
    return "\n".join(parts)[:32000]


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

            CREATE TABLE IF NOT EXISTS user_preferences (
                user_key TEXT NOT NULL,
                pref_key TEXT NOT NULL,
                pref_value TEXT NOT NULL DEFAULT '{}',
                updated_at TEXT NOT NULL,
                PRIMARY KEY (user_key, pref_key)
            );

            CREATE TABLE IF NOT EXISTS resolved_questions (
                question_key TEXT PRIMARY KEY,
                parent_event_id TEXT NOT NULL,
                question_text TEXT NOT NULL,
                resolution_decision_id TEXT NOT NULL DEFAULT '',
                answer_text TEXT NOT NULL DEFAULT '',
                resolved_by_login TEXT NOT NULL DEFAULT '',
                resolved_by_email TEXT NOT NULL DEFAULT '',
                doc_path TEXT NOT NULL DEFAULT '',
                repo_id TEXT NOT NULL DEFAULT 'excalidraw-rs',
                branch TEXT NOT NULL DEFAULT 'main',
                visibility TEXT NOT NULL DEFAULT 'shared',
                resolved_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_resolved_questions_repo
                ON resolved_questions(repo_id, resolved_at DESC);
            """
        )
        conn.commit()


def _init_postgres_schema(pg_url: str) -> None:
    if not HAS_PSYCOPG:
        raise RuntimeError("psycopg package not installed")
    with psycopg.connect(pg_url, connect_timeout=6) as conn:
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
                CREATE INDEX IF NOT EXISTS idx_pg_session_events_created_at
                    ON session_events(created_at DESC);
                CREATE INDEX IF NOT EXISTS idx_pg_session_events_tsv
                    ON session_events USING GIN (search_tsv);

                CREATE TABLE IF NOT EXISTS user_preferences (
                    user_key TEXT NOT NULL,
                    pref_key TEXT NOT NULL,
                    pref_value JSONB NOT NULL DEFAULT '{}'::jsonb,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    PRIMARY KEY (user_key, pref_key)
                );

                CREATE TABLE IF NOT EXISTS resolved_questions (
                    question_key TEXT PRIMARY KEY,
                    parent_event_id TEXT NOT NULL,
                    question_text TEXT NOT NULL,
                    resolution_decision_id TEXT NOT NULL DEFAULT '',
                    answer_text TEXT NOT NULL DEFAULT '',
                    resolved_by_login TEXT NOT NULL DEFAULT '',
                    resolved_by_email TEXT NOT NULL DEFAULT '',
                    doc_path TEXT NOT NULL DEFAULT '',
                    repo_id TEXT NOT NULL DEFAULT 'excalidraw-rs',
                    branch TEXT NOT NULL DEFAULT 'main',
                    visibility TEXT NOT NULL DEFAULT 'shared',
                    resolved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                CREATE INDEX IF NOT EXISTS idx_pg_resolved_questions_repo
                    ON resolved_questions(repo_id, resolved_at DESC);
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
    with psycopg.connect(pg_url, connect_timeout=6, row_factory=dict_row) as conn:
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
        pg_url = _resolve_postgres_url()
        if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
            try:
                return _persist_postgres_event(pg_url, record_with_flag)
            except Exception as exc:
                logger.warning("Postgres DBOS write failed, spilling over to SQLite: %s", exc)
        return _persist_sqlite_event(record_with_flag)

    @DBOS.workflow()
    def _dbos_record_event_workflow(record: dict[str, Any]) -> dict[str, Any]:
        return _dbos_write_event_step(record)

else:

    def _dbos_record_event_workflow(record: dict[str, Any]) -> dict[str, Any]:
        return _persist_sqlite_event({**record, "durable_via_dbos": False})


def migrate_sqlite_to_postgres(pg_url: str | None = None) -> dict[str, Any]:
    target_url = pg_url or _resolve_postgres_url()
    if not target_url or not HAS_PSYCOPG:
        return {"ok": False, "migrated": False, "reason": "postgres_unavailable"}
    if not SQLITE_DB_PATH.is_file():
        return {"ok": True, "migrated": False, "reason": "sqlite_not_present", "events": 0, "questions": 0, "preferences": 0}

    _init_postgres_schema(target_url)
    migrated_events = 0
    migrated_questions = 0
    migrated_prefs = 0
    with _connect_sqlite(read_only=True) as sconn:
        ev_rows = [dict(r) for r in sconn.execute("SELECT * FROM session_events ORDER BY id ASC").fetchall()]
        q_rows = [dict(r) for r in sconn.execute("SELECT * FROM resolved_questions ORDER BY resolved_at ASC").fetchall()]
        p_rows = [dict(r) for r in sconn.execute("SELECT * FROM user_preferences ORDER BY updated_at ASC").fetchall()]

    with psycopg.connect(target_url, connect_timeout=10) as pconn:
        with pconn.cursor() as cur:
            for r in ev_rows:
                fc_raw = r.get("files_changed")
                try:
                    fc_json = json.dumps(json.loads(fc_raw) if isinstance(fc_raw, str) else (fc_raw or []))
                except Exception:
                    fc_json = "[]"
                md_raw = r.get("metadata")
                try:
                    md_json = json.dumps(json.loads(md_raw) if isinstance(md_raw, str) else (md_raw or {}))
                except Exception:
                    md_json = "{}"
                cur.execute(
                    """
                    INSERT INTO session_events (
                        event_id, workflow_id, repo_id, branch, visibility, author_email, github_login,
                        session_id, action_type, title, summary, files_changed, files_text,
                        status, metadata, metadata_search_text, durable_via_dbos, created_at
                    ) VALUES (
                        %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s::jsonb, %s, %s, %s::timestamptz
                    )
                    ON CONFLICT (event_id) DO NOTHING
                    """,
                    (
                        r.get("event_id"),
                        r.get("workflow_id"),
                        r.get("repo_id") or DEFAULT_REPO_ID,
                        r.get("branch") or "main",
                        r.get("visibility") or "shared",
                        r.get("author_email") or "operator@exosystems.net",
                        r.get("github_login") or "",
                        r.get("session_id") or "",
                        r.get("action_type") or "turn",
                        r.get("title") or "",
                        r.get("summary") or "",
                        fc_json,
                        r.get("files_text") or "",
                        r.get("status") or "ok",
                        md_json,
                        r.get("metadata_search_text") or "",
                        bool(r.get("durable_via_dbos")),
                        r.get("created_at") or _iso_now(),
                    ),
                )
                migrated_events += cur.rowcount or 0
            cur.execute(
                "SELECT setval(pg_get_serial_sequence('session_events', 'id'), COALESCE((SELECT MAX(id) FROM session_events), 1), true)"
            )

            for q in q_rows:
                cur.execute(
                    """
                    INSERT INTO resolved_questions (
                        question_key, parent_event_id, question_text, resolution_decision_id,
                        answer_text, resolved_by_login, resolved_by_email, doc_path,
                        repo_id, branch, visibility, resolved_at
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::timestamptz)
                    ON CONFLICT (question_key) DO NOTHING
                    """,
                    (
                        q.get("question_key"),
                        q.get("parent_event_id"),
                        q.get("question_text"),
                        q.get("resolution_decision_id") or "",
                        q.get("answer_text") or "",
                        q.get("resolved_by_login") or "",
                        q.get("resolved_by_email") or "",
                        q.get("doc_path") or "",
                        q.get("repo_id") or DEFAULT_REPO_ID,
                        q.get("branch") or "main",
                        q.get("visibility") or "shared",
                        q.get("resolved_at") or _iso_now(),
                    ),
                )
                migrated_questions += cur.rowcount or 0

            for p in p_rows:
                pv_raw = p.get("pref_value")
                try:
                    pv_json = json.dumps(json.loads(pv_raw) if isinstance(pv_raw, str) else (pv_raw or {}))
                except Exception:
                    pv_json = "{}"
                cur.execute(
                    """
                    INSERT INTO user_preferences (user_key, pref_key, pref_value, updated_at)
                    VALUES (%s, %s, %s::jsonb, %s::timestamptz)
                    ON CONFLICT (user_key, pref_key) DO NOTHING
                    """,
                    (
                        p.get("user_key"),
                        p.get("pref_key"),
                        pv_json,
                        p.get("updated_at") or _iso_now(),
                    ),
                )
                migrated_prefs += cur.rowcount or 0
        pconn.commit()
    return {
        "ok": True,
        "migrated": True,
        "sourceSqlite": str(SQLITE_DB_PATH),
        "sqliteEvents": len(ev_rows),
        "insertedEvents": migrated_events,
        "insertedQuestions": migrated_questions,
        "insertedPreferences": migrated_prefs,
    }


def ensure_initialized() -> dict[str, Any]:
    global _schema_ready, _dbos_launched, _dbos_mode, _dbos_error
    with _init_lock:
        pg_url = _resolve_postgres_url()
        if not _schema_ready:
            _init_sqlite_schema()
            if pg_url and HAS_PSYCOPG:
                try:
                    _init_postgres_schema(pg_url)
                    _dbos_mode = "postgres"
                    _dbos_error = None
                    try:
                        migrate_sqlite_to_postgres(pg_url)
                    except Exception as mig_exc:
                        logger.warning("SQLite->Postgres boot reconciliation skipped: %s", mig_exc)
                except Exception as exc:
                    _dbos_mode = "sqlite"
                    _dbos_error = f"Postgres unreachable ({exc}); using durable SQLite"
            else:
                _dbos_mode = "sqlite"
                if pg_url and not HAS_PSYCOPG:
                    _dbos_error = "psycopg package not installed in Python environment; using durable SQLite"
            _schema_ready = True

        if HAS_DBOS_SDK and not _dbos_launched:
            try:
                if _dbos_mode == "postgres" and pg_url:
                    sys_url = pg_url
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
        "connectionSource": _postgres_source if _dbos_mode == "postgres" else "sqlite",
        "postgresHost": _postgres_host if _dbos_mode == "postgres" else None,
        "postgresDatabase": _postgres_database if _dbos_mode == "postgres" else None,
        "postgresNodeId": _postgres_node_id if _dbos_mode == "postgres" else None,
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
    pg_url = _resolve_postgres_url()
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
    raw_meta = payload.get("metadata")
    merged_meta: dict[str, Any] = dict(raw_meta) if isinstance(raw_meta, dict) else _normalize_metadata(raw_meta)

    for top_key, meta_key in (
        ("userPrompt", "userPrompt"),
        ("decisions", "decisions"),
        ("assistantSummary", "assistantSummary"),
        ("response", "assistantSummary"),
        ("openQuestions", "openQuestions"),
    ):
        val = payload.get(top_key)
        if val is not None and str(val).strip() and meta_key not in merged_meta:
            merged_meta[meta_key] = val

    metadata = _normalize_metadata(merged_meta)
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
    event_id, workflow_id = _compute_deterministic_ids({**payload, **base_record})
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
        if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
            try:
                saved = _persist_postgres_event(pg_url, record)
            except Exception as exc:
                logger.warning("Postgres write failed, spilling over to SQLite: %s", exc)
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
    if login and email:
        return f"(visibility = 'shared' OR (visibility = 'personal' AND (github_login = {ph} OR author_email = {ph})))", [login, email]
    if login:
        return f"(visibility = 'shared' OR (visibility = 'personal' AND github_login = {ph}))", [login]
    if email:
        return f"(visibility = 'shared' OR (visibility = 'personal' AND author_email = {ph}))", [email]
    return "1=1", []


def _parse_action_types(action_type: str | None) -> list[str]:
    if not action_type or action_type.strip().lower() == "all":
        return []
    out: list[str] = []
    for part in str(action_type).split(","):
        cleaned = _clean_text(part, 48).lower()
        if cleaned and cleaned != "all" and cleaned not in out:
            out.append(cleaned)
    return out


def _resolve_order_by(sort: str | None, *, alias: str = "") -> str:
    prefix = f"{alias}." if alias else ""
    key = (sort or "newest").strip().lower()
    if key == "oldest":
        return f"{prefix}created_at ASC, {prefix}id ASC"
    if key == "author":
        return f"LOWER(COALESCE(NULLIF({prefix}github_login, ''), {prefix}author_email)) ASC, {prefix}created_at DESC, {prefix}id DESC"
    if key == "action":
        return f"LOWER({prefix}action_type) ASC, {prefix}created_at DESC, {prefix}id DESC"
    if key == "status":
        return f"LOWER({prefix}status) ASC, {prefix}created_at DESC, {prefix}id DESC"
    return f"{prefix}id DESC"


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
    sort: str | None = "newest",
    limit: int = 40,
) -> dict[str, Any]:
    info = ensure_initialized()
    pg_url = _resolve_postgres_url()
    capped_limit = max(1, min(200, int(limit or 40)))
    clean_query = _clean_text(query, 300)
    action_list = _parse_action_types(action_type)

    if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
        try:
            return _list_postgres_events(
                pg_url=pg_url,
                info=info,
                repo_id=repo_id,
                visibility=visibility,
                branch=branch,
                action_list=action_list,
                author=author,
                github_login=github_login,
                author_email=author_email,
                query=clean_query,
                before_id=before_id,
                sort=sort,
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
    if action_list:
        placeholders = ", ".join("?" for _ in action_list)
        where_parts.append(f"LOWER(s.action_type) IN ({placeholders})")
        params.extend(action_list)
    if author:
        clean_author = _clean_text(author, 160).lower()
        where_parts.append("(LOWER(s.github_login) = ? OR LOWER(s.author_email) = ?)")
        params.extend([clean_author, clean_author])

    vis_sql, vis_params = _build_visibility_clause(visibility, github_login, author_email, pg=False)
    where_parts.append(
        vis_sql.replace("visibility", "s.visibility")
        .replace("github_login", "s.github_login")
        .replace("author_email", "s.author_email")
    )
    params.extend(vis_params)

    if before_id is not None and before_id > 0:
        where_parts.append("s.id < ?")
        params.append(int(before_id))

    where_sql = " AND ".join(where_parts) if where_parts else "1=1"
    order_sql = _resolve_order_by(sort, alias="s")

    with _connect_sqlite(read_only=True) as conn:
        if clean_query:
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
                    ORDER BY score DESC, {order_sql}
                    LIMIT ?
                    """,
                    [fts_q, *params, capped_limit],
                ).fetchall()
            else:
                rows = []
        else:
            rows = conn.execute(
                f"SELECT s.*, NULL AS score FROM session_events s WHERE {where_sql} ORDER BY {order_sql} LIMIT ?",
                [*params, capped_limit],
            ).fetchall()

        events = [_row_to_event(dict(r)) for r in rows]
        next_cursor = events[-1]["id"] if len(events) == capped_limit and (sort or "newest") == "newest" else None
        return {
            "ok": True,
            "events": events,
            "nextBeforeId": next_cursor,
            **info,
        }


def _list_postgres_events(**kw: Any) -> dict[str, Any]:
    pg_url = kw["pg_url"]
    info = kw["info"]
    where_parts: list[str] = []
    params: list[Any] = []
    if kw["repo_id"]:
        where_parts.append("repo_id = %s")
        params.append(_normalize_repo(kw["repo_id"]))
    if kw["branch"]:
        where_parts.append("branch = %s")
        params.append(_normalize_branch(kw["branch"]))
    action_list: list[str] = kw["action_list"]
    if action_list:
        where_parts.append("LOWER(action_type) = ANY(%s)")
        params.append(action_list)
    if kw["author"]:
        clean_author = _clean_text(kw["author"], 160).lower()
        where_parts.append("(LOWER(github_login) = %s OR LOWER(author_email) = %s)")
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
    order_sql = _resolve_order_by(kw.get("sort"))

    with psycopg.connect(pg_url, connect_timeout=6, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            if clean_query:
                cur.execute(
                    f"""
                    SELECT *, ts_rank(search_tsv, websearch_to_tsquery('english', %s)) AS score
                    FROM session_events
                    WHERE search_tsv @@ websearch_to_tsquery('english', %s) AND {where_sql}
                    ORDER BY score DESC, {order_sql}
                    LIMIT %s
                    """,
                    [clean_query, clean_query, *params, kw["limit"]],
                )
            else:
                cur.execute(
                    f"SELECT *, NULL::float AS score FROM session_events WHERE {where_sql} ORDER BY {order_sql} LIMIT %s",
                    [*params, kw["limit"]],
                )
            rows = cur.fetchall()

    events = [_row_to_event(dict(r)) for r in rows]
    next_cursor = events[-1]["id"] if len(events) == kw["limit"] and (kw.get("sort") or "newest") == "newest" else None
    return {"ok": True, "events": events, "nextBeforeId": next_cursor, **info}


def get_session_status(repo_id: str | None = None) -> dict[str, Any]:
    info = ensure_initialized()
    pg_url = _resolve_postgres_url()
    norm_repo = _normalize_repo(repo_id) if repo_id else None
    preset_defs = _get_preset_definitions(info["engine"])

    if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
        try:
            with psycopg.connect(pg_url, connect_timeout=6, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    where_clause = "WHERE repo_id = %s" if norm_repo else ""
                    q_params = (norm_repo,) if norm_repo else ()
                    cur.execute(
                        f"""
                        SELECT COUNT(*)::int AS total,
                               COALESCE(SUM(CASE WHEN visibility = 'shared' THEN 1 ELSE 0 END), 0)::int AS shared_count,
                               COALESCE(SUM(CASE WHEN visibility = 'personal' THEN 1 ELSE 0 END), 0)::int AS personal_count,
                               COALESCE(SUM(CASE WHEN durable_via_dbos THEN 1 ELSE 0 END), 0)::int AS dbos_count,
                               MAX(created_at) AS latest_at
                        FROM session_events {where_clause}
                        """,
                        q_params,
                    )
                    row = cur.fetchone()
                    cur.execute(
                        f"""
                        SELECT COALESCE(NULLIF(github_login, ''), author_email) AS author,
                               COUNT(*)::int AS count, MAX(created_at) AS last_seen
                        FROM session_events {where_clause}
                        GROUP BY COALESCE(NULLIF(github_login, ''), author_email)
                        ORDER BY count DESC LIMIT 20
                        """,
                        q_params,
                    )
                    authors = []
                    for a in cur.fetchall():
                        ls = a.get("last_seen")
                        authors.append(
                            {
                                "author": a["author"],
                                "count": int(a["count"]),
                                "last_seen": ls.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
                                if isinstance(ls, datetime.datetime)
                                else str(ls or ""),
                            }
                        )
                    cur.execute(
                        f"""
                        SELECT DISTINCT LOWER(action_type) AS action_type
                        FROM session_events {where_clause}
                        ORDER BY LOWER(action_type) ASC
                        """,
                        q_params,
                    )
                    distinct_actions = [r["action_type"] for r in cur.fetchall() if r.get("action_type")]

            latest_val = row["latest_at"] if row else None
            latest_iso = (
                latest_val.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
                if isinstance(latest_val, datetime.datetime)
                else (str(latest_val) if latest_val else None)
            )
            return {
                "ok": True,
                **info,
                "repoId": norm_repo or "all",
                "totalEvents": int(row["total"] or 0) if row else 0,
                "sharedEvents": int(row["shared_count"] or 0) if row else 0,
                "personalEvents": int(row["personal_count"] or 0) if row else 0,
                "dbosCheckpointedEvents": int(row["dbos_count"] or 0) if row else 0,
                "latestEventAt": latest_iso,
                "authors": authors,
                "distinctActions": distinct_actions,
                "presets": [p["id"] for p in preset_defs],
                "presetDefinitions": preset_defs,
            }
        except Exception as exc:
            logger.warning("Postgres status failed, falling back to SQLite: %s", exc)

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
                GROUP BY author ORDER BY count DESC LIMIT 20
                """,
                (norm_repo,),
            ).fetchall()
            act_rows = conn.execute(
                "SELECT DISTINCT LOWER(action_type) AS action_type FROM session_events WHERE repo_id = ? ORDER BY action_type ASC",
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
                GROUP BY author ORDER BY count DESC LIMIT 20
                """
            ).fetchall()
            act_rows = conn.execute(
                "SELECT DISTINCT LOWER(action_type) AS action_type FROM session_events ORDER BY action_type ASC"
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
        "distinctActions": [r["action_type"] for r in act_rows if r["action_type"]],
        "presets": [p["id"] for p in preset_defs],
        "presetDefinitions": preset_defs,
    }


def _question_key(parent_event_id: str, question_text: str) -> str:
    seed = f"{parent_event_id.strip()}::{question_text.strip().lower()}"
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()[:24]


def _normalize_user_key(user_key: str | None) -> str:
    raw = _clean_text(user_key, 160).lower()
    if not raw:
        raise ValueError("user_key is required")
    return raw


def get_user_preferences(user_key: str) -> dict[str, Any]:
    info = ensure_initialized()
    norm_user = _normalize_user_key(user_key)
    pg_url = _resolve_postgres_url()
    prefs: dict[str, Any] = {}
    if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
        try:
            with psycopg.connect(pg_url, connect_timeout=6, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT pref_key, pref_value FROM user_preferences WHERE user_key = %s",
                        (norm_user,),
                    )
                    for row in cur.fetchall():
                        prefs[str(row["pref_key"])] = row["pref_value"]
            return {"ok": True, "userKey": norm_user, "preferences": prefs, **info}
        except Exception as exc:
            logger.warning("Postgres get_user_preferences failed, reading SQLite: %s", exc)

    with _connect_sqlite(read_only=True) as conn:
        for row in conn.execute(
            "SELECT pref_key, pref_value FROM user_preferences WHERE user_key = ?",
            (norm_user,),
        ).fetchall():
            try:
                prefs[str(row["pref_key"])] = json.loads(row["pref_value"])
            except Exception:
                prefs[str(row["pref_key"])] = row["pref_value"]
    return {"ok": True, "userKey": norm_user, "preferences": prefs, **info}


def set_user_preference(user_key: str, pref_key: str, pref_value: Any) -> dict[str, Any]:
    ensure_initialized()
    norm_user = _normalize_user_key(user_key)
    norm_key = _clean_text(pref_key, 120)
    if not norm_key:
        raise ValueError("pref_key is required")
    now = _iso_now()
    encoded = json.dumps(pref_value)
    pg_url = _resolve_postgres_url()

    with _connect_sqlite(read_only=False) as conn:
        conn.execute(
            """
            INSERT INTO user_preferences (user_key, pref_key, pref_value, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(user_key, pref_key) DO UPDATE SET
                pref_value = excluded.pref_value,
                updated_at = excluded.updated_at
            """,
            (norm_user, norm_key, encoded, now),
        )
        conn.commit()

    if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
        try:
            with psycopg.connect(pg_url, connect_timeout=6) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO user_preferences (user_key, pref_key, pref_value, updated_at)
                        VALUES (%s, %s, %s::jsonb, %s::timestamptz)
                        ON CONFLICT(user_key, pref_key) DO UPDATE SET
                            pref_value = EXCLUDED.pref_value,
                            updated_at = EXCLUDED.updated_at
                        """,
                        (norm_user, norm_key, encoded, now),
                    )
                conn.commit()
        except Exception as exc:
            logger.warning("Postgres set_user_preference failed (saved to SQLite): %s", exc)

    return get_user_preferences(norm_user)


def list_open_questions(
    *,
    repo_id: str | None = None,
    branch: str | None = None,
    visibility: str | None = "all",
    github_login: str | None = None,
    author_email: str | None = None,
    include_resolved: bool = False,
) -> dict[str, Any]:
    info = ensure_initialized()
    pg_url = _resolve_postgres_url()

    where_parts: list[str] = []
    params: list[Any] = []
    is_pg = bool(_dbos_mode == "postgres" and pg_url and HAS_PSYCOPG)

    if repo_id:
        where_parts.append("repo_id = %s" if is_pg else "repo_id = ?")
        params.append(_normalize_repo(repo_id))
    if branch:
        where_parts.append("branch = %s" if is_pg else "branch = ?")
        params.append(_normalize_branch(branch))
    vis_sql, vis_params = _build_visibility_clause(visibility, github_login, author_email, pg=is_pg)
    where_parts.append(vis_sql)
    params.extend(vis_params)
    where_sql = " AND ".join(where_parts) if where_parts else "1=1"

    event_rows: list[dict[str, Any]] = []
    resolved_map: dict[str, dict[str, Any]] = {}

    if is_pg and pg_url:
        try:
            with psycopg.connect(pg_url, connect_timeout=6, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        f"""
                        SELECT * FROM session_events
                        WHERE {where_sql}
                          AND (
                            (jsonb_typeof(metadata->'openQuestions') = 'array' AND jsonb_array_length(metadata->'openQuestions') > 0)
                            OR (jsonb_typeof(metadata->'openQuestions') = 'string' AND COALESCE(metadata->>'openQuestions', '') <> '')
                          )
                        ORDER BY created_at DESC, id DESC
                        """,
                        params,
                    )
                    event_rows = [dict(r) for r in cur.fetchall()]
                    cur.execute("SELECT * FROM resolved_questions")
                    for r in cur.fetchall():
                        resolved_map[str(r["question_key"])] = dict(r)
        except Exception as exc:
            logger.warning("Postgres list_open_questions failed, reading SQLite: %s", exc)
            is_pg = False

    if not is_pg:
        with _connect_sqlite(read_only=True) as conn:
            rows = conn.execute(
                f"""
                SELECT * FROM session_events
                WHERE {where_sql}
                  AND COALESCE(json_extract(metadata, '$.openQuestions'), '') <> ''
                ORDER BY created_at DESC, id DESC
                """,
                params,
            ).fetchall()
            event_rows = [dict(r) for r in rows]
            for r in conn.execute("SELECT * FROM resolved_questions").fetchall():
                resolved_map[str(r["question_key"])] = dict(r)

    items: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    unresolved_count = 0
    resolved_count = 0

    for raw_row in event_rows:
        ev = _row_to_event(raw_row)
        raw_qs = ev.get("metadata", {}).get("openQuestions")
        q_list: list[str] = []
        if isinstance(raw_qs, list):
            q_list = [str(x).strip() for x in raw_qs if str(x).strip()]
        elif isinstance(raw_qs, str) and raw_qs.strip():
            q_list = [line.strip().lstrip("-*• ").strip() for line in raw_qs.splitlines() if line.strip()]
        for q_text in q_list:
            q_key = _question_key(ev["eventId"], q_text)
            if q_key in seen_keys:
                continue
            seen_keys.add(q_key)
            res_row = resolved_map.get(q_key)
            is_resolved = res_row is not None
            if is_resolved:
                resolved_count += 1
            else:
                unresolved_count += 1
            if is_resolved and not include_resolved:
                continue
            res_at_raw = res_row.get("resolved_at") if res_row else None
            res_at_iso = (
                res_at_raw.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
                if isinstance(res_at_raw, datetime.datetime)
                else (str(res_at_raw) if res_at_raw else None)
            )
            items.append(
                {
                    "questionKey": q_key,
                    "eventId": ev["eventId"],
                    "eventTitle": ev["title"],
                    "question": q_text,
                    "author": ev["githubLogin"] or ev["authorEmail"],
                    "githubLogin": ev["githubLogin"],
                    "authorEmail": ev["authorEmail"],
                    "repoId": ev["repoId"],
                    "branch": ev["branch"],
                    "visibility": ev["visibility"],
                    "filesChanged": ev["filesChanged"],
                    "createdAt": ev["createdAt"],
                    "resolved": is_resolved,
                    "answer": str(res_row.get("answer_text") or "") if res_row else "",
                    "resolutionDecisionId": str(res_row.get("resolution_decision_id") or "") if res_row else "",
                    "resolvedBy": (
                        str(res_row.get("resolved_by_login") or res_row.get("resolved_by_email") or "")
                        if res_row
                        else ""
                    ),
                    "resolvedAt": res_at_iso,
                    "docPath": str(res_row.get("doc_path") or "") if res_row else "",
                }
            )

    return {
        "ok": True,
        "openQuestions": items,
        "unresolvedCount": unresolved_count,
        "resolvedCount": resolved_count,
        **info,
    }


def resolve_open_question(
    *,
    parent_event_id: str,
    question: str,
    answer: str,
    doc_path: str = "",
    repo_id: str | None = None,
    branch: str = "main",
    visibility: str = "shared",
    github_login: str = "",
    author_email: str = "",
    update_workflow: bool = True,
) -> dict[str, Any]:
    clean_parent = _clean_text(parent_event_id, 120)
    clean_q = _clean_text(question, 4000)
    clean_a = _clean_text(answer, 8000)
    clean_doc = _clean_text(doc_path, 400)
    if not clean_parent or not clean_q or not clean_a:
        raise ValueError("parentEventId, question, and answer are required")

    q_key = _question_key(clean_parent, clean_q)
    norm_repo = _normalize_repo(repo_id)
    norm_branch = _normalize_branch(branch)
    norm_vis = _normalize_visibility(visibility)
    now = _iso_now()

    decision_event = record_session_event(
        {
            "repoId": norm_repo,
            "branch": norm_branch,
            "visibility": norm_vis,
            "githubLogin": github_login,
            "authorEmail": author_email,
            "sessionId": "open-question-resolution",
            "actionType": "decision",
            "title": f"Resolved open question: {clean_q[:120]}",
            "summary": f"Question: {clean_q}\n\nOwner Decision: {clean_a}",
            "filesChanged": [clean_doc] if clean_doc else [],
            "status": "ok",
            "metadata": {
                "resolvedQuestionKey": q_key,
                "parentEventId": clean_parent,
                "resolvedQuestion": clean_q,
                "decisions": clean_a,
                "docPath": clean_doc,
                "feedDocsAndWorkflows": bool(update_workflow),
            },
        }
    )

    decision_id = str(decision_event.get("eventId") or "")
    pg_url = _resolve_postgres_url()

    with _connect_sqlite(read_only=False) as conn:
        conn.execute(
            """
            INSERT INTO resolved_questions (
                question_key, parent_event_id, question_text, resolution_decision_id,
                answer_text, resolved_by_login, resolved_by_email, doc_path,
                repo_id, branch, visibility, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(question_key) DO UPDATE SET
                resolution_decision_id = excluded.resolution_decision_id,
                answer_text = excluded.answer_text,
                resolved_by_login = excluded.resolved_by_login,
                resolved_by_email = excluded.resolved_by_email,
                doc_path = excluded.doc_path,
                resolved_at = excluded.resolved_at
            """,
            (
                q_key,
                clean_parent,
                clean_q,
                decision_id,
                clean_a,
                _clean_text(github_login, 80),
                _clean_text(author_email, 160),
                clean_doc,
                norm_repo,
                norm_branch,
                norm_vis,
                now,
            ),
        )
        conn.commit()

    if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
        try:
            with psycopg.connect(pg_url, connect_timeout=6) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO resolved_questions (
                            question_key, parent_event_id, question_text, resolution_decision_id,
                            answer_text, resolved_by_login, resolved_by_email, doc_path,
                            repo_id, branch, visibility, resolved_at
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::timestamptz)
                        ON CONFLICT(question_key) DO UPDATE SET
                            resolution_decision_id = EXCLUDED.resolution_decision_id,
                            answer_text = EXCLUDED.answer_text,
                            resolved_by_login = EXCLUDED.resolved_by_login,
                            resolved_by_email = EXCLUDED.resolved_by_email,
                            doc_path = EXCLUDED.doc_path,
                            resolved_at = EXCLUDED.resolved_at
                        """,
                        (
                            q_key,
                            clean_parent,
                            clean_q,
                            decision_id,
                            clean_a,
                            _clean_text(github_login, 80),
                            _clean_text(author_email, 160),
                            clean_doc,
                            norm_repo,
                            norm_branch,
                            norm_vis,
                            now,
                        ),
                    )
                conn.commit()
        except Exception as exc:
            logger.warning("Postgres resolve_open_question failed (saved to SQLite): %s", exc)

    refreshed = list_open_questions(
        repo_id=repo_id,
        branch=branch,
        visibility=visibility,
        github_login=github_login,
        author_email=author_email,
    )
    return {
        "ok": True,
        "questionKey": q_key,
        "resolutionDecisionId": decision_id,
        "event": decision_event,
        **refreshed,
    }


def append_event_metadata(event_id: str, extra_meta: dict[str, Any]) -> dict[str, Any]:
    info = ensure_initialized()
    clean_id = _clean_text(event_id, 120)
    if not clean_id:
        raise ValueError("eventId is required")
    clean_extra = _normalize_metadata(extra_meta)
    pg_url = _resolve_postgres_url()
    updated_event: dict[str, Any] | None = None

    with _connect_sqlite(read_only=False) as conn:
        row = conn.execute("SELECT * FROM session_events WHERE event_id = ?", (clean_id,)).fetchone()
        if row:
            ev = _row_to_event(dict(row))
            merged = {**(ev.get("metadata") or {}), **clean_extra}
            search_text = _build_metadata_search_text(merged)
            conn.execute(
                "UPDATE session_events SET metadata = ?, metadata_search_text = ? WHERE event_id = ?",
                (json.dumps(merged), search_text, clean_id),
            )
            conn.commit()
            updated_row = conn.execute("SELECT * FROM session_events WHERE event_id = ?", (clean_id,)).fetchone()
            if updated_row:
                updated_event = _row_to_event(dict(updated_row))

    if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
        try:
            with psycopg.connect(pg_url, connect_timeout=6, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT * FROM session_events WHERE event_id = %s", (clean_id,))
                    row = cur.fetchone()
                    if row:
                        ev = _row_to_event(dict(row))
                        merged = {**(ev.get("metadata") or {}), **clean_extra}
                        search_text = _build_metadata_search_text(merged)
                        cur.execute(
                            """
                            UPDATE session_events
                            SET metadata = %s::jsonb, metadata_search_text = %s
                            WHERE event_id = %s
                            RETURNING *
                            """,
                            (json.dumps(merged), search_text, clean_id),
                        )
                        u_row = cur.fetchone()
                        if u_row:
                            updated_event = _row_to_event(dict(u_row))
                conn.commit()
        except Exception as exc:
            logger.warning("Postgres append_event_metadata failed: %s", exc)

    if updated_event is None:
        return {"ok": False, "error": f"Event '{clean_id}' not found", **info}
    return {"ok": True, "event": updated_event, **info}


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
        action_type="decision,discussion,chat-turn",
        limit=40,
    )
    status = get_session_status(repo_id=repo_id)
    oq_res = list_open_questions(
        repo_id=repo_id,
        branch=branch,
        visibility=visibility,
        github_login=github_login,
        author_email=author_email,
        include_resolved=False,
    )

    return {
        "ok": True,
        "status": status,
        "recentEvents": recent_res["events"],
        "recentDecisions": decisions_res["events"],
        "openQuestions": oq_res["openQuestions"],
        "unresolvedOpenQuestionCount": oq_res["unresolvedCount"],
    }


def _strip_sql_comments_and_strings(sql: str) -> tuple[str, list[str]]:
    """Strip SQL comments & single/dollar-quoted string literals to prevent bypasses."""
    out: list[str] = []
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""
        if ch == "-" and nxt == "-":
            i += 2
            while i < n and sql[i] != "\n":
                i += 1
            out.append(" ")
            continue
        if ch == "/" and nxt == "*":
            i += 2
            closed = False
            while i + 1 < n:
                if sql[i] == "*" and sql[i + 1] == "/":
                    i += 2
                    closed = True
                    break
                i += 1
            if not closed:
                raise ValueError("Unclosed block comment in SQL query")
            out.append(" ")
            continue
        if ch == "'":
            i += 1
            closed = False
            while i < n:
                if sql[i] == "'" and i + 1 < n and sql[i + 1] == "'":
                    i += 2
                elif sql[i] == "'":
                    i += 1
                    closed = True
                    break
                else:
                    i += 1
            if not closed:
                raise ValueError("Unclosed string literal in SQL query")
            out.append(" '' ")
            continue
        if ch == "$":
            m = re.match(r"^\$[a-zA-Z0-9_]*\$", sql[i:])
            if m:
                tag = m.group(0)
                end_idx = sql.find(tag, i + len(tag))
                if end_idx == -1:
                    raise ValueError("Unclosed dollar-quoted string in SQL query")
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

    stripped, tokens = _strip_sql_comments_and_strings(cleaned)
    if not stripped:
        raise ValueError("SQL query cannot be empty")
    if ";" in stripped:
        raise ValueError("Multiple SQL statements are prohibited")
    first = (tokens[0] if tokens else "").upper()
    if first not in ("SELECT", "WITH"):
        raise ValueError("Only read-only SELECT or WITH queries are permitted")
    if first == "WITH" and not any(t.upper() == "SELECT" for t in tokens):
        raise ValueError("WITH query must terminate in a SELECT statement")
    if SQL_FORBIDDEN_KEYWORDS.search(stripped):
        raise ValueError("Query contains forbidden write, DDL, PRAGMA, or transaction keywords")
    if SQL_FORBIDDEN_FUNCTIONS.search(stripped):
        raise ValueError("Query calls a restricted system function")
    if re.search(r"\b(?:INTO\s+OUTFILE|INTO\s+DUMPFILE)\b", stripped, re.IGNORECASE):
        raise ValueError("File export clauses are prohibited")
    return cleaned


def _serialize_cell(val: Any) -> Any:
    if isinstance(val, datetime.datetime):
        return val.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(val, datetime.date):
        return val.isoformat()
    return val


def execute_read_only_sql(
    raw_sql: str | None = None,
    *,
    preset: str | None = None,
    page: int = 1,
    page_size: int | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    info = ensure_initialized()
    pg_url = _resolve_postgres_url()
    preset_defs = {p["id"]: p["sql"] for p in _get_preset_definitions(info["engine"])}
    if preset:
        if preset not in preset_defs:
            raise ValueError(f"Unknown SQL preset: {preset}")
        raw_sql = preset_defs[preset]

    clean_sql = validate_read_only_sql(raw_sql or "")
    requested_page = max(1, int(page or 1))
    # Justified UI pagination window: 200 rows per page keeps browser DOM snappy while Previous/Next reach 100% of totalRows.
    effective_page_size = max(1, min(200, int(page_size or limit or 200)))
    t0 = time.monotonic()

    count_sql = f"SELECT COUNT(*) AS total_rows FROM ({clean_sql}) AS _session_query_count"
    paged_sql_pg = f"SELECT * FROM ({clean_sql}) AS _session_query_view LIMIT %s OFFSET %s"
    paged_sql_sqlite = f"SELECT * FROM ({clean_sql}) AS _session_query_view LIMIT ? OFFSET ?"

    if _dbos_mode == "postgres" and pg_url and HAS_PSYCOPG:
        with psycopg.connect(pg_url, connect_timeout=6, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute("BEGIN READ ONLY")
                # Justified VPS safety bound: stops runaway ad-hoc read-only user SQL queries after 3s on shared 2 GB hardware.
                cur.execute("SET LOCAL statement_timeout = '3000ms'")
                cur.execute(count_sql)
                count_row = cur.fetchone()
                total_rows = max(0, int((count_row or {}).get("total_rows") or 0))
                total_pages = max(1, math.ceil(total_rows / effective_page_size))
                safe_page = min(requested_page, total_pages)
                offset = (safe_page - 1) * effective_page_size
                cur.execute(paged_sql_pg, (effective_page_size, offset))
                raw_rows = cur.fetchall()
                rows = [{k: _serialize_cell(v) for k, v in dict(r).items()} for r in raw_rows]
                columns = list(rows[0].keys()) if rows else [d.name for d in (cur.description or [])]
                conn.rollback()
        return {
            "ok": True,
            "engine": "postgres",
            "columns": columns,
            "rows": rows,
            "rowCount": len(rows),
            "page": safe_page,
            "pageSize": effective_page_size,
            "totalRows": total_rows,
            "totalPages": total_pages,
            "truncated": total_rows > safe_page * effective_page_size,
            "durationMs": int(round((time.monotonic() - t0) * 1000)),
            "sql": clean_sql,
        }

    with _connect_sqlite(read_only=True) as conn:
        count_row = conn.execute(count_sql).fetchone()
        total_rows = max(0, int(count_row["total_rows"] if count_row else 0))
        total_pages = max(1, math.ceil(total_rows / effective_page_size))
        safe_page = min(requested_page, total_pages)
        offset = (safe_page - 1) * effective_page_size
        cur = conn.execute(paged_sql_sqlite, (effective_page_size, offset))
        fetched = cur.fetchall()
        columns = [d[0] for d in (cur.description or [])]
        rows = [{k: _serialize_cell(v) for k, v in dict(r).items()} for r in fetched]
    return {
        "ok": True,
        "engine": info["engine"],
        "columns": columns,
        "rows": rows,
        "rowCount": len(rows),
        "page": safe_page,
        "pageSize": effective_page_size,
        "totalRows": total_rows,
        "totalPages": total_pages,
        "truncated": total_rows > safe_page * effective_page_size,
        "durationMs": int(round((time.monotonic() - t0) * 1000)),
        "sql": clean_sql,
    }


def _resolve_opencode_binary() -> Path | None:
    for candidate in (
        Path("/usr/local/bin/opencode"),
        CACHE_DIR / "bin/opencode",
    ):
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate
    found = shutil.which("opencode")
    return Path(found) if found else None


def _load_opencode_free_whitelist() -> list[str]:
    cfg_candidates = [
        Path(os.environ.get("OPENCODE_CONFIG", "")),
        RUNTIME_DIR / "opencode-config/opencode.jsonc",
        FACTORY_HOME / ".config/opencode/opencode.jsonc",
        Path(__file__).resolve().parent / "opencode.jsonc",
    ]
    for cfg in cfg_candidates:
        if not str(cfg) or not cfg.is_file():
            continue
        try:
            data = json.loads(cfg.read_text(encoding="utf-8"))
            out: list[str] = []
            providers = data.get("provider", {}) or {}
            enabled = data.get("enabled_providers") or list(providers.keys())
            for prov_name in enabled:
                prov_cfg = providers.get(prov_name) or {}
                whitelist = prov_cfg.get("whitelist") or list((prov_cfg.get("models") or {}).keys())
                if isinstance(whitelist, list):
                    for item in whitelist:
                        raw = str(item).strip()
                        if not raw:
                            continue
                        full = raw if raw.startswith(f"{prov_name}/") else f"{prov_name}/{raw}"
                        if full not in out:
                            out.append(full)
            if out:
                return out
        except Exception:
            continue
    return ["opencode/hy4-flash-free"]


def _resolve_tier_model(tier: str, explicit_model: str | None = None) -> tuple[str, list[str]]:
    allowed = _load_opencode_free_whitelist()
    if explicit_model and explicit_model.strip():
        chosen = explicit_model.strip()
        if "/" not in chosen:
            chosen = f"opencode/{chosen}"
        if allowed and chosen not in allowed:
            # Permit any explicitly enabled provider prefix configured in opencode.jsonc
            prov = chosen.split("/", 1)[0]
            if not any(m.startswith(f"{prov}/") for m in allowed):
                raise ValueError(
                    f"Rejected '{chosen}': only configured provider models are permitted ({', '.join(allowed)})"
                )
        return chosen, allowed

    tier_norm = (tier or "L").strip().upper()
    preferred_by_tier = {
        "L": ("opencode/hy4-flash-free", "opencode/deepseek-v4.1-flash-free", "opencode/big-pickle"),
        "M": ("opencode/nemotron-3.5-lightning-free", "opencode/flint-40b-free", "opencode/hy4-flash-free"),
        "S": ("opencode/mimo-v2.6-flash-free", "opencode/beam-free", "opencode/hy4-flash-free"),
    }
    for candidate in preferred_by_tier.get(tier_norm, preferred_by_tier["L"]):
        if candidate in allowed:
            return candidate, allowed
    return allowed[0], allowed


def _collect_git_changed_files(workdir: Path) -> set[str]:
    try:
        res = subprocess.run(
            ["git", "-C", str(workdir), "status", "--porcelain"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if res.returncode != 0:
            return set()
        out: set[str] = set()
        for line in res.stdout.splitlines():
            if len(line) >= 4:
                path_part = line[3:].strip()
                if " -> " in path_part:
                    path_part = path_part.split(" -> ", 1)[1].strip()
                if path_part:
                    out.add(path_part)
        return out
    except Exception:
        return set()


def run_opencode_with_dbos(
    prompt: str,
    *,
    tier: str = "L",
    model: str | None = None,
    repo_id: str | None = None,
    branch: str = "main",
    visibility: str = "shared",
    author_email: str = "",
    github_login: str = "",
    workdir: str | None = None,
    timeout_sec: int = 240,
) -> dict[str, Any]:
    clean_prompt = _clean_text(prompt, 12000)
    if not clean_prompt:
        raise ValueError("Task prompt is required")
    oc_bin = _resolve_opencode_binary()
    if not oc_bin:
        raise FileNotFoundError("opencode binary not found on this host")

    chosen_model, _allowed = _resolve_tier_model(tier, model)
    repo_dir = Path(workdir) if workdir else Path(os.environ.get("EXCALIDRAW_RS_ROOT", str(RUNTIME_DIR / "Excalidraw-rs")))
    if not repo_dir.exists():
        repo_dir = Path.cwd()

    before_files = _collect_git_changed_files(repo_dir)

    child_env = {**os.environ}
    file_env = _read_optional_env_file()
    for k, v in file_env.items():
        if k not in child_env and v:
            child_env[k] = v
    opencode_config_dir = child_env.get("OPENCODE_CONFIG_DIR") or str(RUNTIME_DIR / "opencode-config")
    child_env.setdefault("XDG_CONFIG_HOME", str(FACTORY_HOME / ".config"))
    child_env["OPENCODE_CONFIG_DIR"] = opencode_config_dir
    child_env.setdefault("OPENCODE_CONFIG", str(Path(opencode_config_dir) / "opencode.jsonc"))

    t0 = time.monotonic()
    proc = subprocess.run(
        [str(oc_bin), "run", "--model", chosen_model, clean_prompt],
        cwd=str(repo_dir),
        env=child_env,
        capture_output=True,
        text=True,
        timeout=max(15, int(timeout_sec or 240)),
        check=False,
    )
    duration_ms = int(round((time.monotonic() - t0) * 1000))
    after_files = _collect_git_changed_files(repo_dir)
    touched_files = sorted(after_files - before_files) or sorted(after_files)

    combined_output = (proc.stdout or "").strip() or (proc.stderr or "").strip()
    summary_tail = combined_output[-3000:] if len(combined_output) > 3000 else combined_output
    status_label = "ok" if proc.returncode == 0 else "error"

    saved_event = record_session_event(
        {
            "repoId": repo_id or DEFAULT_REPO_ID,
            "branch": branch or "main",
            "visibility": visibility or "shared",
            "authorEmail": author_email,
            "githubLogin": github_login,
            "sessionId": f"opencode-{chosen_model.split('/')[-1]}",
            "actionType": "work",
            "title": f"OpenCode ({tier.upper()}: {chosen_model}) — {clean_prompt[:90]}",
            "summary": summary_tail or f"OpenCode run completed with exit code {proc.returncode}.",
            "filesChanged": touched_files,
            "status": status_label,
            "metadata": {
                "userPrompt": clean_prompt,
                "assistantSummary": summary_tail,
                "model": chosen_model,
                "tier": tier.upper(),
                "exitCode": proc.returncode,
                "durationMs": duration_ms,
                "workdir": str(repo_dir),
            },
        }
    )

    return {
        "ok": proc.returncode == 0,
        "model": chosen_model,
        "tier": tier.upper(),
        "exitCode": proc.returncode,
        "durationMs": duration_ms,
        "filesChanged": touched_files,
        "output": combined_output,
        "event": saved_event,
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
    p_log.add_argument("--sort", default="newest")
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
    p_rec.add_argument("--status", default="ok")
    p_rec.add_argument("--user-prompt", default="")
    p_rec.add_argument("--decisions", default="")
    p_rec.add_argument("--response", default="")
    p_rec.add_argument("--open-questions", default="")
    p_rec.add_argument("--files", default="[]")
    p_rec.add_argument("--metadata", default="{}")

    p_sql = sub.add_parser("sql")
    p_sql.add_argument("--json-stdin", action="store_true")
    p_sql.add_argument("--query", default=None)
    p_sql.add_argument("--preset", default=None)
    p_sql.add_argument("--page", type=int, default=1)
    p_sql.add_argument("--page-size", type=int, default=200)
    p_sql.add_argument("--limit", type=int, default=None)

    p_oc = sub.add_parser("opencode-run")
    p_oc.add_argument("prompt")
    p_oc.add_argument("--tier", default="L")
    p_oc.add_argument("--model", default="")
    p_oc.add_argument("--repo", default=DEFAULT_REPO_ID)
    p_oc.add_argument("--branch", default="main")
    p_oc.add_argument("--visibility", default="shared", choices=ALLOWED_VISIBILITIES)
    p_oc.add_argument("--author-email", default="")
    p_oc.add_argument("--login", default="")
    p_oc.add_argument("--workdir", default=None)
    p_oc.add_argument("--timeout", type=int, default=240)

    p_prefs_get = sub.add_parser("prefs-get")
    p_prefs_get.add_argument("--user-key", required=True)

    p_prefs_set = sub.add_parser("prefs-set")
    p_prefs_set.add_argument("--json-stdin", action="store_true")
    p_prefs_set.add_argument("--user-key", default="")
    p_prefs_set.add_argument("--pref-key", default="")
    p_prefs_set.add_argument("--pref-value", default="{}")

    p_oq = sub.add_parser("open-questions")
    p_oq.add_argument("--repo", default=None)
    p_oq.add_argument("--branch", default=None)
    p_oq.add_argument("--visibility", default="all")
    p_oq.add_argument("--login", default=None)
    p_oq.add_argument("--email", default=None)
    p_oq.add_argument("--include-resolved", action="store_true")

    p_oq_res = sub.add_parser("resolve-question")
    p_oq_res.add_argument("--json-stdin", action="store_true")

    p_app_meta = sub.add_parser("append-metadata")
    p_app_meta.add_argument("--json-stdin", action="store_true")

    sub.add_parser("migrate-to-pg")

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
                    sort=q_req.get("sort", "newest"),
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
                    sort=args.sort,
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
                    "status": args.status,
                    "userPrompt": args.user_prompt,
                    "decisions": args.decisions,
                    "assistantSummary": args.response,
                    "openQuestions": args.open_questions,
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
                    page=int(sql_req.get("page") or 1),
                    page_size=int(sql_req.get("pageSize") or sql_req.get("limit") or 200),
                )
            else:
                out = execute_read_only_sql(
                    args.query,
                    preset=args.preset,
                    page=args.page,
                    page_size=args.page_size or args.limit,
                )
        elif args.cmd == "opencode-run":
            out = run_opencode_with_dbos(
                args.prompt,
                tier=args.tier,
                model=args.model,
                repo_id=args.repo,
                branch=args.branch,
                visibility=args.visibility,
                author_email=args.author_email,
                github_login=args.login,
                workdir=args.workdir,
                timeout_sec=args.timeout,
            )
        elif args.cmd == "prefs-get":
            out = get_user_preferences(args.user_key)
        elif args.cmd == "prefs-set":
            if args.json_stdin:
                pr = json.loads(sys.stdin.read() or "{}")
                out = set_user_preference(pr.get("userKey") or "", pr.get("prefKey") or "", pr.get("prefValue"))
            else:
                out = set_user_preference(args.user_key, args.pref_key, json.loads(args.pref_value or "{}"))
        elif args.cmd == "open-questions":
            out = list_open_questions(
                repo_id=args.repo,
                branch=args.branch,
                visibility=args.visibility,
                github_login=args.login,
                author_email=args.email,
                include_resolved=args.include_resolved,
            )
        elif args.cmd == "resolve-question":
            rq = json.loads(sys.stdin.read() or "{}") if args.json_stdin else {}
            out = resolve_open_question(
                parent_event_id=rq.get("parentEventId") or "",
                question=rq.get("question") or "",
                answer=rq.get("answer") or "",
                doc_path=rq.get("docPath") or "",
                repo_id=rq.get("repoId"),
                branch=rq.get("branch") or "main",
                visibility=rq.get("visibility") or "shared",
                github_login=rq.get("githubLogin") or "",
                author_email=rq.get("authorEmail") or "",
                update_workflow=bool(rq.get("updateWorkflow", True)),
            )
        elif args.cmd == "append-metadata":
            am = json.loads(sys.stdin.read() or "{}") if args.json_stdin else {}
            out = append_event_metadata(am.get("eventId") or "", am.get("metadata") or {})
        elif args.cmd == "migrate-to-pg":
            out = migrate_sqlite_to_postgres()
        else:
            raise ValueError(f"Unknown command: {args.cmd}")

        print(json.dumps(out, indent=2, default=str))
        return 0 if out.get("ok", True) else 1
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(_cli_main(sys.argv[1:]))
