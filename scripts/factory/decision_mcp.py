#!/usr/bin/env python3
"""Supervised local System-1 decisioning MCP server (Julia-1-ONNX) on 127.0.0.1:3178."""
from __future__ import annotations

import argparse
from collections import deque
import contextlib
import datetime
import gc
import json
import logging
import math
import os
from pathlib import Path
import threading
import time
from typing import Any

import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.sse import SseServerTransport
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
import numpy as np
import onnxruntime as ort
from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse, Response
from starlette.routing import Mount, Route
from tokenizers import Tokenizer
import uvicorn

CACHE_DIR = Path(os.environ.get("FACTORY_CACHE_DIR", "/root/.factory-cache"))
MODEL_DIR = Path(
    os.environ.get(
        "DECISION_MODEL_DIR",
        str(CACHE_DIR / "decision-model/julia-1-onnx"),
    )
)
PID_FILE = Path(os.environ.get("DECISION_PID_FILE", "/tmp/decision-mcp.pid"))
LOW_RAM = os.environ.get("FACTORY_LOW_RAM", "0") == "1"
LAZY_LOAD = os.environ.get("DECISION_LAZY_LOAD", "1" if LOW_RAM else "0") == "1"
IDLE_UNLOAD_SEC = max(0, int(os.environ.get("DECISION_IDLE_UNLOAD_SEC", "300" if LOW_RAM else "0")))

MODEL_ID = "local/julia-1-onnx"
UPSTREAM_REPO = "SupersonicLabs/Julia-1-ONNX"
TYPES = {"choice": 0, "score": 1, "noul": 2}
MAX_LENGTH = 1024
HEAD_LENGTH = 256

logging.basicConfig(level=logging.INFO, format="[decision] %(levelname)s - %(message)s")
logger = logging.getLogger("decision_mcp")

_engine_lock = threading.Lock()
_session: ort.InferenceSession | None = None
_tokenizer: Tokenizer | None = None
_cls_id = 2
_sep_id = 1
_mask_id = 4
_mask_token = "<mask>"
_last_error: str | None = None
_warm_ms: int | None = None
_last_used_mono = 0.0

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
        "id": f"decision-{seq}",
        "server": "decision-model",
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
    async def __call__(self, scope, receive, send) -> None:
        return None


def _model_files_ready() -> bool:
    return (
        (MODEL_DIR / "model.onnx").is_file()
        and (MODEL_DIR / "model.onnx.data").is_file()
        and (MODEL_DIR / "tokenizer.json").is_file()
    )


def _get_engine() -> tuple[ort.InferenceSession, Tokenizer]:
    global _session, _tokenizer, _cls_id, _sep_id, _mask_id, _mask_token, _last_error, _warm_ms, _last_used_mono
    with _engine_lock:
        _last_used_mono = time.monotonic()
        if _session is not None and _tokenizer is not None:
            return _session, _tokenizer
        if not _model_files_ready():
            raise RuntimeError(f"Decision model weights pending in {MODEL_DIR}")
        t0 = time.monotonic()
        try:
            tok = Tokenizer.from_file(str(MODEL_DIR / "tokenizer.json"))
            cfg_path = MODEL_DIR / "tokenizer_config.json"
            if cfg_path.is_file():
                cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
                cls_tok = cfg.get("cls_token") or cfg.get("bos_token") or "<bos>"
                sep_tok = cfg.get("sep_token") or cfg.get("eos_token") or "<eos>"
                mask_tok = cfg.get("mask_token") or "<mask>"
            else:
                cls_tok, sep_tok, mask_tok = "<bos>", "<eos>", "<mask>"

            _cls_id = tok.token_to_id(cls_tok) if tok.token_to_id(cls_tok) is not None else 2
            _sep_id = tok.token_to_id(sep_tok) if tok.token_to_id(sep_tok) is not None else 1
            _mask_id = tok.token_to_id(mask_tok) if tok.token_to_id(mask_tok) is not None else 4
            _mask_token = mask_tok

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = 1 if LOW_RAM else min(4, max(1, os.cpu_count() or 2))
            opts.inter_op_num_threads = 1
            if LOW_RAM:
                opts.enable_cpu_mem_arena = False
                opts.enable_mem_pattern = False
            sess = ort.InferenceSession(
                str(MODEL_DIR / "model.onnx"),
                sess_options=opts,
                providers=["CPUExecutionProvider"],
            )
            _tokenizer = tok
            _session = sess
            _last_error = None
            _warm_ms = int(round((time.monotonic() - t0) * 1000))
            _last_used_mono = time.monotonic()
            logger.info("Loaded %s in %dms (low_ram=%s)", MODEL_ID, _warm_ms, LOW_RAM)
            return _session, _tokenizer
        except Exception as exc:
            _last_error = str(exc)
            raise


def _unload_idle_loop() -> None:
    global _session, _tokenizer
    while IDLE_UNLOAD_SEC > 0:
        time.sleep(min(30, max(5, IDLE_UNLOAD_SEC // 4)))
        with _engine_lock:
            if _session is not None and _last_used_mono > 0 and (time.monotonic() - _last_used_mono) >= IDLE_UNLOAD_SEC:
                _session = None
                _tokenizer = None
                gc.collect()
                logger.info("Unloaded %s after %ds idle to reclaim RAM", MODEL_ID, IDLE_UNLOAD_SEC)


def _encode_text(tok: Tokenizer, text: str) -> list[int]:
    return list(tok.encode(text, add_special_tokens=False).ids)


def _serialize_row(tok: Tokenizer, row: dict[str, Any], strict: bool = False) -> dict[str, Any]:
    kind = str(row.get("type") or "choice").strip().lower()
    if kind not in TYPES:
        raise ValueError(f"Unsupported decision type '{kind}' (expected choice, score, or noul)")
    question = row.get("question")
    options = row.get("options")
    raw_state = row.get("state", "")
    if not isinstance(question, str) or not question.strip():
        raise ValueError("question must be a non-empty string")
    if not isinstance(options, list) or len(options) < 2 or len(options) > 20:
        raise ValueError("options must contain 2 to 20 non-empty strings")
    clean_options = [str(o) for o in options]
    if any(not o for o in clean_options):
        raise ValueError("options must not contain empty strings")
    if kind == "noul" and len(clean_options) != 2:
        raise ValueError("noul (yes/no) decisions require exactly 2 options")

    if isinstance(raw_state, str):
        state_str = raw_state
    else:
        state_str = json.dumps(raw_state, ensure_ascii=False)

    clean = lambda s: s.replace(_mask_token, " ")
    if strict and any(_mask_token in x for x in (state_str, question, *clean_options)):
        raise ValueError("Reserved model marker in request")

    head = _encode_text(tok, f"{kind} question: {clean(question)}")
    option_ids = [_encode_text(tok, f" {clean(o)}") for o in clean_options]
    if strict and any(len(x) > 48 for x in option_ids):
        raise ValueError("Option exceeds 48-token model contract")

    encoded_options = [[_mask_id, *x[:48]] for x in option_ids]
    budget = HEAD_LENGTH - sum(len(x) for x in encoded_options)
    if budget < 16:
        per_opt = max(4, (HEAD_LENGTH - 16) // len(encoded_options))
        encoded_options = [x[:per_opt] for x in encoded_options]
        budget = HEAD_LENGTH - sum(len(x) for x in encoded_options)

    if strict and (len(head) > budget or any(len(x) != len(y) + 1 for x, y in zip(encoded_options, option_ids))):
        raise ValueError("Question/options exceed lossless head budget")

    ids: list[int] = [_cls_id, *head[: max(8, budget)], _sep_id]
    markers: list[int] = []
    for opt in encoded_options:
        markers.append(len(ids))
        ids.extend(opt)
    ids.append(_sep_id)

    state_ids = _encode_text(tok, clean(state_str))
    room = MAX_LENGTH - len(ids) - 1
    if room < 1:
        raise ValueError("Question/options exceed sequence budget")
    if strict and len(state_ids) > room:
        raise ValueError("State exceeds lossless context budget")
    ids.extend(state_ids[:room])
    ids.append(_sep_id)
    return {"ids": ids, "markers": markers, "qtype": TYPES[kind], "options": clean_options, "type": kind}


def _softmax(vals: list[float]) -> list[float]:
    peak = max(vals)
    exps = [math.exp(x - peak) for x in vals]
    total = sum(exps) or 1.0
    return [x / total for x in exps]


def run_decisions(rows: list[dict[str, Any]], strict: bool = False) -> list[dict[str, Any]]:
    if not rows:
        return []
    sess, tok = _get_engine()
    items = [_serialize_row(tok, row, strict=strict) for row in rows]
    batch = len(items)
    seq_len = ((max(len(x["ids"]) for x in items) + 7) // 8) * 8
    max_opts = max(len(x["markers"]) for x in items)

    input_ids = np.zeros((batch, seq_len), dtype=np.int64)
    attention_mask = np.zeros((batch, seq_len), dtype=np.int64)
    marker_pos = np.zeros((batch, max_opts), dtype=np.int64)
    marker_mask = np.zeros((batch, max_opts), dtype=bool)
    qtype = np.zeros((batch,), dtype=np.int64)

    for i, item in enumerate(items):
        n = len(item["ids"])
        input_ids[i, :n] = item["ids"]
        attention_mask[i, :n] = 1
        m = len(item["markers"])
        marker_pos[i, :m] = item["markers"]
        marker_mask[i, :m] = True
        qtype[i] = item["qtype"]

    t0 = time.monotonic()
    logits_out = sess.run(
        None,
        {
            "input_ids": input_ids,
            "attention_mask": attention_mask,
            "marker_pos": marker_pos,
            "marker_mask": marker_mask,
            "qtype": qtype,
        },
    )[0]
    dur_ms = int(round((time.monotonic() - t0) * 1000))
    with _engine_lock:
        global _last_used_mono
        _last_used_mono = time.monotonic()

    results: list[dict[str, Any]] = []
    for i, item in enumerate(items):
        count = len(item["markers"])
        raw_logits = [float(x) for x in logits_out[i, :count]]
        probs = _softmax(raw_logits)
        best_idx = max(range(count), key=lambda idx: probs[idx])
        results.append(
            {
                "index": best_idx,
                "answer": item["options"][best_idx],
                "probabilities": [round(p, 6) for p in probs],
                "logits": [round(v, 5) for v in raw_logits],
                "options": item["options"],
                "type": item["type"],
                "model": MODEL_ID,
                "durationMs": dur_ms,
            }
        )
    return results


def _decision_tools() -> list[types.Tool]:
    return [
        types.Tool(
            name="decide",
            description="Run fast non-generative System-1 decisioning (Julia-1-ONNX) over a state, question, and 2-20 candidate options.",
            inputSchema={
                "type": "object",
                "properties": {
                    "state": {"type": "string", "description": "Context, diff, log, or JSON state to evaluate."},
                    "question": {"type": "string", "description": "Decision question."},
                    "options": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 2,
                        "maxItems": 20,
                    },
                    "type": {"type": "string", "enum": ["choice", "score", "noul"], "default": "choice"},
                },
                "required": ["state", "question", "options"],
            },
        ),
        types.Tool(
            name="decide_yes_no",
            description="Calibrated boolean (noul) yes/no check with zero LLM token generation.",
            inputSchema={
                "type": "object",
                "properties": {
                    "state": {"type": "string"},
                    "question": {"type": "string"},
                },
                "required": ["state", "question"],
            },
        ),
        types.Tool(
            name="decide_score",
            description="Calibrated rubric scoring across ordered rating labels.",
            inputSchema={
                "type": "object",
                "properties": {
                    "state": {"type": "string"},
                    "question": {"type": "string"},
                    "levels": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 2,
                        "maxItems": 20,
                    },
                },
                "required": ["state", "question", "levels"],
            },
        ),
        types.Tool(
            name="decide_batch",
            description="Evaluate multiple System-1 decision items in one ONNX forward pass.",
            inputSchema={
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "state": {"type": "string"},
                                "question": {"type": "string"},
                                "options": {"type": "array", "items": {"type": "string"}},
                                "type": {"type": "string", "enum": ["choice", "score", "noul"]},
                            },
                            "required": ["state", "question", "options"],
                        },
                    }
                },
                "required": ["items"],
            },
        ),
    ]


async def _handle_list_tools() -> list[types.Tool]:
    seq, t0 = _begin_op("tools/list", "4 decision tools")
    _end_op(seq, "tools/list", "4 decision tools", t0, "ok")
    return _decision_tools()


async def _handle_call_tool(name: str, arguments: dict) -> dict | list:
    target = str(arguments.get("question") or f"{len(arguments.get('items', []))} items")[:48]
    seq, t0 = _begin_op(f"tool:{name}", target)
    try:
        if name == "decide":
            out = run_decisions([arguments])[0]
        elif name == "decide_yes_no":
            out = run_decisions(
                [
                    {
                        "state": arguments["state"],
                        "question": arguments["question"],
                        "options": ["No", "Yes"],
                        "type": "noul",
                    }
                ]
            )[0]
        elif name == "decide_score":
            out = run_decisions(
                [
                    {
                        "state": arguments["state"],
                        "question": arguments["question"],
                        "options": arguments["levels"],
                        "type": "score",
                    }
                ]
            )[0]
        elif name == "decide_batch":
            out = {"results": run_decisions(list(arguments.get("items", [])))}
        else:
            raise ValueError(f"Unknown tool: {name}")

        _end_op(seq, f"tool:{name}", target, t0, "ok", MODEL_ID)
        return out
    except Exception as exc:
        _end_op(seq, f"tool:{name}", target, t0, "error", str(exc))
        raise


if hasattr(Server, "call_tool"):
    app_mcp = Server("decision-model")

    @app_mcp.list_tools()
    async def list_tools() -> list[types.Tool]:
        return await _handle_list_tools()

    @app_mcp.call_tool()
    async def call_tool(name: str, arguments: dict) -> list[types.TextContent]:
        out = await _handle_call_tool(name, arguments or {})
        return [types.TextContent(type="text", text=json.dumps(out, indent=2))]
else:
    async def _v2_list_tools(_ctx, _params) -> types.ListToolsResult:
        return types.ListToolsResult(tools=await _handle_list_tools())

    async def _v2_call_tool(_ctx, params: types.CallToolRequestParams) -> types.CallToolResult:
        out = await _handle_call_tool(params.name, dict(params.arguments or {}))
        return types.CallToolResult(
            content=[types.TextContent(type="text", text=json.dumps(out, indent=2))],
            structuredContent=out if isinstance(out, dict) else {"results": out},
        )

    app_mcp = Server(
        "decision-model",
        on_list_tools=_v2_list_tools,
        on_call_tool=_v2_call_tool,
    )


def _health_payload() -> dict[str, Any]:
    files_ok = _model_files_ready()
    session_loaded = _session is not None and _tokenizer is not None
    if files_ok and not session_loaded and not LAZY_LOAD and _last_error is None:
        try:
            _get_engine()
            session_loaded = True
        except Exception:
            session_loaded = False
    ready = (files_ok and _last_error is None) if LAZY_LOAD else session_loaded
    return {
        "ok": True,
        "ready": ready,
        "filesPresent": files_ok,
        "sessionLoaded": session_loaded,
        "lazyLoad": LAZY_LOAD,
        "idleUnloadSec": IDLE_UNLOAD_SEC,
        "model": MODEL_ID,
        "upstream": UPSTREAM_REPO,
        "params": "144.3M",
        "license": "Apache-2.0",
        "backend": "onnxruntime-cpu",
        "modelDir": str(MODEL_DIR),
        "warmMs": _warm_ms,
        "error": _last_error,
    }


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
        return JSONResponse(_health_payload())

    async def activity(_request):
        with _activity_lock:
            return JSONResponse({"ok": True, "activeOp": _active_op, "events": list(_activity_log)})

    async def decide_endpoint(request):
        body = await request.json()
        rows = body.get("items") if isinstance(body, dict) and isinstance(body.get("items"), list) else [body]
        strict = bool(body.get("strict", False)) if isinstance(body, dict) else False
        seq, t0 = _begin_op("http:/decide", str(rows[0].get("question", "decision"))[:48] if rows else "empty")
        try:
            res = run_decisions(rows, strict=strict)
            _end_op(seq, "http:/decide", f"{len(res)} result(s)", t0, "ok", MODEL_ID)
            if isinstance(body, dict) and "items" in body:
                return JSONResponse({"ok": True, "results": res})
            return JSONResponse({"ok": True, **res[0]})
        except Exception as exc:
            _end_op(seq, "http:/decide", "error", t0, "error", str(exc))
            return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)

    starlette_app = Starlette(
        lifespan=lifespan,
        routes=[
            Route("/health", endpoint=health, methods=["GET"]),
            Route("/activity", endpoint=activity, methods=["GET"]),
            Route("/decide", endpoint=decide_endpoint, methods=["POST"]),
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
    parser.add_argument("--port", type=int, default=3178)
    args = parser.parse_args()

    PID_FILE.parent.mkdir(parents=True, exist_ok=True)
    PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    if IDLE_UNLOAD_SEC > 0:
        threading.Thread(target=_unload_idle_loop, daemon=True).start()
    if _model_files_ready() and not LAZY_LOAD:
        try:
            _get_engine()
        except Exception as exc:
            logger.warning("Deferred decision model warmup: %s", exc)
    logger.info(
        "Decision MCP server ready (/mcp + /sse + /decide, lazy=%s, idle_unload=%ss) on %s:%s",
        LAZY_LOAD,
        IDLE_UNLOAD_SEC,
        args.host,
        args.port,
    )
    uvicorn.run(build_starlette_app(), host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
