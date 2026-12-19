import asyncio
import ast
import base64
import json
import os
import posixpath
import re
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse
from datetime import datetime, timezone
from uuid import uuid4

import httpx
from fastapi import APIRouter, HTTPException

from app.config import PROJECT_ROOT
from app.sentinel_models import (
    ActionListResponse,
    ActionCreateRequest,
    ActionUpdateRequest,
    CodeValidationRequest,
    IncidentAction,
    IncidentLifecycleResponse,
    GitHubScanRequest,
    LogAnalysisRequest,
    MemorySearchRequest,
)

router = APIRouter()
_ACTIONS: dict[str, list[dict[str, Any]]] = {}

_DEMO_SCENARIOS: dict[str, dict[str, Any]] = {
    "INC-1042": {
        "id": "INC-1042",
        "title": "Checkout database timeout",
        "category": "DATABASE",
        "summary": "Connection-pool saturation delayed checkout queries.",
        "logs": (
            "2026-12-01T10:42:11Z ERROR checkout.db pool acquire timed out after 3000ms\n"
            "2026-12-01T10:42:12Z WARN checkout.db active connections 48/50\n"
            "2026-12-01T10:42:13Z INFO checkout request failed request_id=req-1042"
        ),
        "similarity": "Pool acquisition timed out while connection usage reached 48/50.",
        "difference": "This incident's trace points to database connection acquisition.",
        "failed": "Increasing request retries amplified load and did not release connections.",
        "verified": "Restore pool headroom and close connections in the checkout error path.",
        "source_ids": ["memory-demo-1042", "runbook-db-pool-03"],
        "lifecycle": {
            "incident_info": {"incident_id": "INC-1042", "title": "Checkout database timeout", "source_ids": ["memory-demo-1042"]},
            "root_cause": {"possible": ["Connection-pool saturation"], "verified": ["Active connections reached 48/50 before acquisition timed out."]},
            "evidence": [{"source_id": "memory-demo-1042", "text": "pool acquire timed out after 3000ms; active connections 48/50"}],
            "failed_attempts": [{"source_id": "memory-demo-1042", "text": "Increasing retries amplified load."}],
            "successful_resolutions": [{"source_id": "memory-demo-1042", "text": "Closed connections on the checkout error path."}],
            "verified_resolutions": [{"source_id": "runbook-db-pool-03", "text": "Pool headroom and error-path cleanup verified by load test."}],
            "prevention": [{"source_id": "runbook-db-pool-03", "text": "Alert at 80% pool utilization."}],
            "lessons_learned": [{"source_id": "memory-demo-1042", "text": "Retries are not a substitute for releasing database connections."}],
        },
    },
    "INC-1043": {
        "id": "INC-1043",
        "title": "Order lock contention",
        "category": "DATABASE",
        "summary": "A long-running transaction held row locks during checkout.",
        "logs": (
            "2026-12-08T14:03:21Z ERROR checkout.db lock wait exceeded 5000ms\n"
            "2026-12-08T14:03:22Z WARN transaction age 8.4s table=orders\n"
            "2026-12-08T14:03:24Z INFO checkout recovered after transaction rollback"
        ),
        "similarity": "Checkout stalled on database resources, as in INC-1042.",
        "difference": "This trace identifies a row-lock wait, not pool exhaustion.",
        "failed": "Adding connections did not reduce lock duration.",
        "verified": "Shorten the transaction and move external calls outside the lock.",
        "source_ids": ["memory-demo-1043", "runbook-db-lock-02"],
        "lifecycle": {
            "incident_info": {"incident_id": "INC-1043", "title": "Order lock contention", "source_ids": ["memory-demo-1043"]},
            "root_cause": {"possible": ["Long-running transaction held an order row lock"], "verified": ["Lock wait exceeded five seconds and transaction age was 8.4 seconds."]},
            "evidence": [{"source_id": "memory-demo-1043", "text": "lock wait exceeded 5000ms; transaction age 8.4s"}],
            "failed_attempts": [{"source_id": "memory-demo-1043", "text": "Adding connections did not reduce lock duration."}],
            "successful_resolutions": [{"source_id": "memory-demo-1043", "text": "Moved external calls outside the transaction."}],
            "verified_resolutions": [{"source_id": "runbook-db-lock-02", "text": "Transaction duration dropped in regression load test."}],
            "prevention": [{"source_id": "runbook-db-lock-02", "text": "Track transaction age and lock-wait percentiles."}],
            "lessons_learned": [{"source_id": "memory-demo-1043", "text": "Pool size and lock duration are different failure modes."}],
        },
    },
    "INC-1044": {
        "id": "INC-1044",
        "title": "Checkout network interruption",
        "category": "NETWORK",
        "summary": "Intermittent connection resets occurred between checkout and the payment gateway.",
        "logs": (
            "2026-12-15T09:18:01Z ERROR checkout.gateway connection reset by peer\n"
            "2026-12-15T09:18:02Z WARN gateway request timeout host=payments.example\n"
            "2026-12-15T09:18:04Z INFO checkout retry scheduled attempt=2"
        ),
        "similarity": "Timeout wording resembles INC-1042.",
        "difference": "This trace identifies a remote gateway reset, not database pool saturation.",
        "failed": "Do not blindly apply INC-1042's database-pool fix; it does not address the network path.",
        "verified": "Check gateway health and use bounded retries with idempotency protection.",
        "source_ids": ["memory-demo-1044", "runbook-network-05"],
        "lifecycle": {
            "incident_info": {"incident_id": "INC-1044", "title": "Checkout network interruption", "source_ids": ["memory-demo-1044"]},
            "root_cause": {"possible": ["Remote gateway interruption"], "verified": ["The payment gateway reset the connection."]},
            "evidence": [{"source_id": "memory-demo-1044", "text": "connection reset by peer; gateway request timeout"}],
            "failed_attempts": [{"source_id": "memory-demo-1044", "text": "Do not reuse INC-1042's database-pool fix; this is a network-path failure."}],
            "successful_resolutions": [{"source_id": "memory-demo-1044", "text": "Bounded retries with idempotency protection."}],
            "verified_resolutions": [{"source_id": "runbook-network-05", "text": "Retry policy verified against gateway reset simulations."}],
            "prevention": [{"source_id": "runbook-network-05", "text": "Alert on gateway reset rate and verify idempotency keys."}],
            "lessons_learned": [{"source_id": "memory-demo-1044", "text": "Similar timeout language does not prove a shared root cause."}],
        },
    },
}

_DEMO_MEMORY = [
    {
        "id": "memory-demo-1042",
        "incident_id": "INC-1042",
        "kind": "Historical Incidents",
        "text": "Checkout database timeout. Pool acquire timed out at 3000ms with 48/50 connections active.",
        "source_ids": ["memory-demo-1042", "runbook-db-pool-03"],
    },
    {
        "id": "memory-demo-failed-1042",
        "incident_id": "INC-1042",
        "kind": "Failed Attempts",
        "text": "Increasing retries amplified database load and did not release connections.",
        "source_ids": ["memory-demo-1042"],
    },
    {
        "id": "memory-demo-verified-1042",
        "incident_id": "INC-1042",
        "kind": "Verified Fixes",
        "text": "Connection cleanup on the checkout error path passed the load test.",
        "source_ids": ["runbook-db-pool-03"],
    },
    {
        "id": "memory-demo-1044",
        "incident_id": "INC-1044",
        "kind": "Organizational Lessons",
        "text": "A gateway connection reset is not a database-pool incident. Do not blindly reuse INC-1042's fix.",
        "source_ids": ["memory-demo-1044", "runbook-network-05"],
    },
]


def _classify_logs(logs: str) -> dict[str, Any]:
    lines = logs.splitlines()
    severity = {
        "ERROR": [index for index, line in enumerate(lines, 1) if re.search(r"\b(ERROR|FATAL|CRITICAL)\b", line, re.I)],
        "WARN": [index for index, line in enumerate(lines, 1) if re.search(r"\b(WARN|WARNING)\b", line, re.I)],
        "INFO": [index for index, line in enumerate(lines, 1) if re.search(r"\bINFO\b", line, re.I)],
    }
    terms = {
        "DATABASE": ("database", "db.", "sql", "query", "pool", "transaction", "lock"),
        "NETWORK": ("network", "connection reset", "gateway", "socket", "dns", "tls", "unreachable"),
        "APPLICATION": ("exception", "traceback", "attributeerror", "nullpointer", "panic", "unhandled"),
        "AUTHENTICATION": ("unauthorized", "forbidden", "invalid token", "authentication", "permission denied", "401", "403"),
        "PERFORMANCE": ("latency", "slow", "timeout", "timed out", "duration", "cpu", "memory pressure"),
    }
    lowered = logs.lower()
    scores = {
        category: sum(1 for term in category_terms if term in lowered)
        for category, category_terms in terms.items()
    }
    ranked = sorted(
        ((category, score) for category, score in scores.items() if score),
        key=lambda item: item[1],
        reverse=True,
    )
    dual = scores["DATABASE"] > 0 and scores["PERFORMANCE"] > 0
    category = "UNKNOWN" if not ranked else ranked[0][0]
    if dual:
        category = "AMBIGUOUS"
        ranked = sorted(
            (("DATABASE", scores["DATABASE"]), ("PERFORMANCE", scores["PERFORMANCE"])),
            key=lambda item: item[1],
            reverse=True,
        )
    elif len(ranked) > 1 and ranked[0][1] == ranked[1][1]:
        category = "AMBIGUOUS"

    max_score = max((score for _, score in ranked), default=0)
    hypotheses = []
    for candidate, score in ranked[:3]:
        citations = [
            {"line": index, "text": lines[index - 1].strip()}
            for index in range(1, len(lines) + 1)
            if any(term in lines[index - 1].lower() for term in terms[candidate])
        ][:3]
        hypotheses.append({
            "category": candidate,
            "confidence": min(94, 58 + score * 9 + (8 if score == max_score else 0)),
            "summary": {
                "DATABASE": "Database resource or query contention is plausible.",
                "NETWORK": "A remote connection or transport failure is plausible.",
                "APPLICATION": "An application exception or unhandled state is plausible.",
                "AUTHENTICATION": "Credentials or authorization may have been rejected.",
                "PERFORMANCE": "A latency or resource-pressure issue is plausible.",
            }[candidate],
            "citations": citations,
        })

    facts = []
    for severity_name, indexes in severity.items():
        if indexes:
            facts.append({
                "text": f"{len(indexes)} {severity_name} log line(s) were present.",
                "citations": indexes[:5],
            })
    for index, line in enumerate(lines, 1):
        if re.search(r"timed out|timeout|connection reset|unauthorized|forbidden", line, re.I):
            facts.append({"text": "Observed log event: " + line.strip(), "citations": [index]})
            if len(facts) >= 5:
                break

    return {
        "category": category,
        "dual_hypothesis": (
            ["DATABASE", "PERFORMANCE"] if dual else
            [item[0] for item in ranked[:2]] if category == "AMBIGUOUS" else []
        ),
        "severity_counts": {key: len(value) for key, value in severity.items()},
        "highlighted_lines": [
            {"line": index, "text": lines[index - 1].strip(), "severity": severity_name}
            for severity_name, indexes in severity.items()
            for index in indexes[:8]
        ],
        "hypotheses": hypotheses,
        "verified_facts": facts,
    }


def _delimiter_syntax_error(source: str) -> dict[str, Any] | None:
    pairs = {")": "(", "]": "[", "}": "{"}
    stack: list[tuple[str, int]] = []
    quote: str | None = None
    escaped = False
    line_comment = False
    block_comment = False
    line_number = 1
    index = 0
    while index < len(source):
        character = source[index]
        following = source[index + 1] if index + 1 < len(source) else ""
        if character == "\n":
            line_number += 1
            line_comment = False
            index += 1
            continue
        if line_comment:
            index += 1
            continue
        if block_comment:
            if character == "*" and following == "/":
                block_comment = False
                index += 2
            else:
                index += 1
            continue
        if quote:
            if escaped:
                escaped = False
            elif character == "\\":
                escaped = True
            elif character == quote:
                quote = None
            index += 1
            continue
        if character == "/" and following == "/":
            line_comment = True
            index += 2
            continue
        if character == "/" and following == "*":
            block_comment = True
            index += 2
            continue
        if character == "/":
            prefix = source[:index].rstrip()
            starts_regex = (
                not prefix
                or prefix[-1] in "([{,:;=!?&|+-*%^~<>"
                or re.search(r"\b(?:return|throw|case|delete|void|typeof|instanceof|in|of|yield|await|new)\s*$", prefix)
            )
            if starts_regex:
                cursor = index + 1
                escaped_regex = False
                character_class = False
                while cursor < len(source) and source[cursor] != "\n":
                    current = source[cursor]
                    if escaped_regex:
                        escaped_regex = False
                    elif current == "\\":
                        escaped_regex = True
                    elif current == "[":
                        character_class = True
                    elif current == "]":
                        character_class = False
                    elif current == "/" and not character_class:
                        cursor += 1
                        while cursor < len(source) and source[cursor].isalpha():
                            cursor += 1
                        break
                    cursor += 1
                if cursor > index + 1:
                    index = cursor
                    continue
        if character in {"'", '"', "`"}:
            quote = character
        elif character in "([{":
            stack.append((character, line_number))
        elif character in ")]}":
            if not stack or stack[-1][0] != pairs[character]:
                return {"line": line_number, "column": None, "message": f"Unexpected {character}."}
            stack.pop()
        index += 1
    if quote:
        return {"line": line_number, "column": None, "message": "Unclosed string literal."}
    if block_comment:
        return {"line": line_number, "column": None, "message": "Unclosed block comment."}
    if stack:
        return {"line": stack[-1][1], "column": None, "message": f"Unclosed {stack[-1][0]}."}
    return None


@lru_cache(maxsize=1)
def _project_graph() -> dict[str, Any]:
    source_roots = [PROJECT_ROOT / "backend" / "app", PROJECT_ROOT / "frontend" / "src"]
    ignored_names = {"__pycache__", "node_modules", ".venv", "dist", "build"}
    source_files: list[Path] = []
    for source_root in source_roots:
        for path in source_root.rglob("*"):
            if (
                path.is_file()
                and not any(part in ignored_names for part in path.parts)
                and path.suffix.lower() in {".py", ".js", ".jsx", ".ts", ".tsx"}
            ):
                source_files.append(path)
                if len(source_files) >= 180:
                    break

    files: list[dict[str, Any]] = []
    symbols: list[dict[str, Any]] = []
    imports_by_path: dict[str, list[str]] = {}
    source_by_path: dict[str, str] = {}
    for path in source_files:
        relative = path.relative_to(PROJECT_ROOT).as_posix()
        try:
            content = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        source_by_path[relative] = content
        file_symbols: list[dict[str, Any]] = []
        imports: list[str] = []
        syntax_error: str | None = None
        if path.suffix.lower() == ".py":
            try:
                tree = ast.parse(content)
                for node in ast.walk(tree):
                    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        symbol = {
                            "name": node.name,
                            "kind": "class" if isinstance(node, ast.ClassDef) else "function",
                            "file": relative,
                            "line": node.lineno,
                        }
                        file_symbols.append(symbol)
                        symbols.append(symbol)
                    elif isinstance(node, ast.Import):
                        imports.extend(alias.name for alias in node.names)
                    elif isinstance(node, ast.ImportFrom) and node.module:
                        imports.append(node.module)
            except SyntaxError as error:
                syntax_error = f"{error.msg} (line {error.lineno})"
        else:
            for match in re.finditer(r"^\s*(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)|^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)", content, re.M):
                name = match.group(1) or match.group(2)
                symbol = {
                    "name": name,
                    "kind": "class" if "class " in match.group(0) else "function",
                    "file": relative,
                    "line": content.count("\n", 0, match.start()) + 1,
                }
                file_symbols.append(symbol)
                symbols.append(symbol)
            imports.extend(re.findall(r"\b(?:from|import)\s*['\"]([^'\"]+)['\"]", content))
            imports.extend(re.findall(r"\bfrom\s+['\"]([^'\"]+)['\"]", content))
            if path.suffix.lower() in {".js", ".ts"}:
                syntax_error = _delimiter_syntax_error(content)
        imports = list(dict.fromkeys(imports))
        imports_by_path[relative] = imports
        files.append({
            "path": relative,
            "loc": len(content.splitlines()),
            "symbol_count": len(file_symbols),
            "syntax_error": syntax_error,
            "imports": imports,
        })

    known_paths = {item["path"] for item in files}
    edges: list[dict[str, str]] = []
    edge_keys: set[tuple[str, str]] = set()
    for path, imports in imports_by_path.items():
        for imported in imports:
            if imported.startswith("."):
                base = (Path(path).parent / imported).as_posix()
            else:
                base = imported.replace(".", "/")
            candidates = [base] + [
                f"{base}{suffix}" for suffix in (".py", ".js", ".jsx", ".ts", ".tsx")
            ] + [
                f"{base}/index{suffix}" for suffix in (".js", ".jsx", ".ts", ".tsx")
            ]
            match = next(
                (candidate for candidate in candidates if candidate in known_paths),
                next((known for known in known_paths if known.endswith("/" + base + ".py")), None),
            )
            if match and match != path and (path, match) not in edge_keys:
                edges.append({"source": path, "target": match})
                edge_keys.add((path, match))

    dependency_counts: dict[str, int] = {}
    for item in files:
        visited: set[str] = set()
        pending = [item["path"]]
        while pending:
            target = pending.pop()
            for edge in edges:
                if edge["target"] == target and edge["source"] not in visited:
                    visited.add(edge["source"])
                    pending.append(edge["source"])
        dependency_counts[item["path"]] = len(visited)
    nodes = [
        {
            "id": item["path"],
            "name": Path(item["path"]).name,
            "path": item["path"],
            "status": "error" if item["syntax_error"] else "unchanged",
            "loc": item["loc"],
            "symbols": item["symbol_count"],
            "syntax_errors": 1 if item["syntax_error"] else 0,
            "weight": min(100, max(8, item["loc"])),
            "impact": min(
                100,
                max(1, round((dependency_counts[item["path"]] + 1) / max(len(files), 1) * 100)),
            ),
        }
        for item in files
    ]
    return {
        "nodes": nodes,
        "edges": edges,
        "files": files,
        "symbols": symbols,
        "stats": {
            "files": len(files),
            "symbols": len(symbols),
            "syntax_errors": sum(bool(item["syntax_error"]) for item in files),
            "syntax_checked": sum(Path(item["path"]).suffix.lower() in {".py", ".js", ".ts"} for item in files),
            "syntax_unsupported": sum(Path(item["path"]).suffix.lower() in {".jsx", ".tsx"} for item in files),
        },
    }


@router.get("/api/sentinel/health")
async def sentinel_health() -> dict[str, Any]:
    hindsight_url = os.getenv("HINDSIGHT_URL", "").rstrip("/")
    hindsight_status = "demo"
    hindsight_configured = bool(hindsight_url)
    if hindsight_url:
        try:
            async with httpx.AsyncClient(timeout=4) as client:
                response = await client.get(
                    f"{hindsight_url}/health",
                    headers={"Authorization": f"Bearer {os.getenv('HINDSIGHT_API_KEY')}"}
                    if os.getenv("HINDSIGHT_API_KEY")
                    else {},
                )
                response.raise_for_status()
            hindsight_status = "configured"
        except httpx.HTTPError:
            hindsight_status = "unavailable"
    return {
        "backend": {"status": "online"},
        "hindsight": {"status": hindsight_status, "configured": hindsight_configured},
        "model": "Groq Llama 3.3 70B Versatile" if os.getenv("GROQ_API_KEY") else "Local demo analysis",
    }


@router.get("/api/overview")
async def overview() -> dict[str, Any]:
    graph = _project_graph()
    return {
        "active_incidents": [
            {"id": "INC-1043", "title": "Order lock contention", "severity": "High", "category": "DATABASE", "status": "Investigating"},
            {"id": "INC-1044", "title": "Checkout network interruption", "severity": "Medium", "category": "NETWORK", "status": "Monitoring"},
        ],
        "recurring_patterns": [
            {"title": "Timeout wording across distinct systems", "count": 3, "note": "Check the failing dependency before reusing a fix."},
            {"title": "Checkout connection pressure", "count": 2, "note": "Pool exhaustion and row locks require different remedies."},
        ],
        "codebase": graph["stats"],
        "recent_fixes": [
            {"id": "FIX-208", "title": "Bounded gateway retries with idempotency", "incident": "INC-1044", "status": "Verified"},
            {"id": "FIX-203", "title": "Release checkout connections on failure", "incident": "INC-1042", "status": "Verified"},
        ],
        "graph": graph,
    }


@router.get("/api/demo/scenarios")
async def demo_scenarios() -> dict[str, Any]:
    return {
        "synthetic": True,
        "scenarios": [
            {key: value for key, value in scenario.items() if key != "lifecycle"}
            for scenario in _DEMO_SCENARIOS.values()
        ],
    }


@router.post("/api/demo/scenarios/{incident_id}")
async def run_demo_scenario(incident_id: str) -> dict[str, Any]:
    scenario = _DEMO_SCENARIOS.get(incident_id)
    if scenario is None:
        raise HTTPException(status_code=404, detail="Unknown guided demo scenario.")
    return {
        **{key: value for key, value in scenario.items() if key != "lifecycle"},
        "synthetic": True,
        "memory_write": False,
    }


@router.post("/api/logs/analyze")
async def analyze_logs(request: LogAnalysisRequest) -> dict[str, Any]:
    result = _classify_logs(request.logs)
    result["incident_id"] = request.incident_id
    result["line_count"] = len(request.logs.splitlines())
    result["model"] = "local-evidence-classifier"
    if request.use_model:
        api_key = os.getenv("GROQ_API_KEY")
        if not api_key:
            result["warning"] = "GROQ_API_KEY is not configured; local evidence analysis was used."
            return result
        prompt = (
            "Analyze the incident log below. Return JSON with keys category, dual_hypothesis, "
            "and hypotheses. category must be one of DATABASE, NETWORK, APPLICATION, "
            "AUTHENTICATION, PERFORMANCE, UNKNOWN, AMBIGUOUS. Each hypothesis must include "
            "category, confidence (0-95), summary, and citations (an array of exact 1-based "
            "line numbers). Do not invent facts or citations. Keep DATABASE and PERFORMANCE "
            "as separate hypotheses when both are plausible. Logs:\n"
            + "\n".join(f"{index}: {line}" for index, line in enumerate(request.logs.splitlines(), 1))
        )
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                response = await client.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": "llama-3.3-70b-versatile",
                        "messages": [
                            {"role": "system", "content": "Return strict JSON only."},
                            {"role": "user", "content": prompt},
                        ],
                        "response_format": {"type": "json_object"},
                        "temperature": 0.1,
                    },
                )
                response.raise_for_status()
            generated = json.loads(response.json()["choices"][0]["message"]["content"])
            if not isinstance(generated, dict):
                raise ValueError("Groq returned a non-object analysis response.")
            allowed = {"DATABASE", "NETWORK", "APPLICATION", "AUTHENTICATION", "PERFORMANCE", "UNKNOWN", "AMBIGUOUS"}
            category = generated.get("category")
            if category not in allowed:
                raise ValueError("Groq returned an unsupported incident category.")
            actual_lines = request.logs.splitlines()
            hypotheses = []
            for item in generated.get("hypotheses", [])[:3]:
                if not isinstance(item, dict):
                    continue
                hypothesis_category = item.get("category")
                if hypothesis_category not in allowed:
                    continue
                citation_numbers = [
                    number for number in item.get("citations", [])
                    if isinstance(number, int) and 1 <= number <= len(actual_lines)
                ]
                hypotheses.append({
                    "category": hypothesis_category,
                    "confidence": max(0, min(95, int(item.get("confidence", 0)))),
                    "summary": str(item.get("summary", ""))[:500],
                    "citations": [
                        {"line": number, "text": actual_lines[number - 1].strip()}
                        for number in citation_numbers
                    ],
                })
            if not hypotheses:
                raise ValueError("Groq returned no usable, cited hypotheses.")
            local_dual_hypothesis = result["dual_hypothesis"]
            if local_dual_hypothesis == ["DATABASE", "PERFORMANCE"]:
                category = "AMBIGUOUS"
                for candidate in ("DATABASE", "PERFORMANCE"):
                    if not any(item["category"] == candidate for item in hypotheses):
                        hypotheses.append(next(
                            item for item in result["hypotheses"]
                            if item["category"] == candidate
                        ))
            result["category"] = category
            result["dual_hypothesis"] = local_dual_hypothesis or [
                candidate for candidate in generated.get("dual_hypothesis", [])
                if candidate in allowed
            ]
            result["hypotheses"] = hypotheses
            result["model"] = "llama-3.3-70b-versatile"
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as error:
            result["warning"] = f"Groq analysis failed; local evidence analysis was used: {error}"
    return result


@router.get("/api/incidents/{incident_id}/lifecycle", response_model=IncidentLifecycleResponse)
async def incident_lifecycle(incident_id: str) -> dict[str, Any]:
    scenario = _DEMO_SCENARIOS.get(incident_id)
    if scenario is None:
        raise HTTPException(status_code=404, detail="Lifecycle record not found.")
    return {
        "incident_id": incident_id,
        "lifecycle": {
            **scenario["lifecycle"],
            "source_ids": scenario["source_ids"],
        },
        "synthetic": True,
    }


@router.get("/api/incidents/{incident_id}/actions", response_model=ActionListResponse)
async def list_actions(incident_id: str) -> dict[str, Any]:
    return {"incident_id": incident_id, "actions": _ACTIONS.get(incident_id, [])}


@router.post("/api/incidents/{incident_id}/actions", response_model=IncidentAction)
async def create_action(incident_id: str, request: ActionCreateRequest) -> dict[str, Any]:
    action = {
        "action_id": uuid4().hex[:12],
        "recommendation": request.recommendation,
        "status": "Suggested",
        "timestamps": {"Suggested": datetime.now(timezone.utc).isoformat()},
        "notes": [],
    }
    _ACTIONS.setdefault(incident_id, []).append(action)
    return action


@router.patch("/api/incidents/{incident_id}/actions/{action_id}", response_model=IncidentAction)
async def advance_action(
    incident_id: str,
    action_id: str,
    request: ActionUpdateRequest,
) -> dict[str, Any]:
    action = next(
        (item for item in _ACTIONS.get(incident_id, []) if item["action_id"] == action_id),
        None,
    )
    if action is None:
        raise HTTPException(status_code=404, detail="Action not found.")
    sequence = ["Suggested", "Attempted", "Successful", "Verified"]
    expected_index = sequence.index(action["status"]) + 1
    if expected_index >= len(sequence) or sequence[expected_index] != request.status:
        raise HTTPException(status_code=409, detail="Advance action status one step at a time.")
    action["status"] = request.status
    action["timestamps"][request.status] = datetime.now(timezone.utc).isoformat()
    if request.note:
        action["notes"].append(request.note)
    return action


@router.get("/api/codebase/project-graph")
async def project_graph() -> dict[str, Any]:
    return _project_graph()


def _github_repository(value: str) -> tuple[str, str, str]:
    repo_url = value.strip()
    if "://" in repo_url:
        parsed = urlparse(repo_url)
        try:
            port = parsed.port
        except ValueError as error:
            raise HTTPException(status_code=400, detail="Enter an HTTPS GitHub repository URL or owner/repository.") from error
        if (
            parsed.scheme.lower() != "https"
            or parsed.hostname is None
            or parsed.hostname.lower() != "github.com"
            or parsed.username
            or parsed.password
            or port not in (None, 443)
            or parsed.query
            or parsed.fragment
        ):
            raise HTTPException(status_code=400, detail="Enter an HTTPS GitHub repository URL or owner/repository.")
        path = parsed.path.strip("/")
    else:
        path = repo_url.strip("/")

    if path.lower().endswith(".git"):
        path = path[:-4]
    parts = path.split("/")
    if len(parts) != 2:
        raise HTTPException(status_code=400, detail="Use exactly owner/repository; local paths and subpaths are not allowed.")
    owner, repository = parts
    if (
        not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})", owner)
        or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", repository)
        or repository in {".", ".."}
        or ".." in repository
    ):
        raise HTTPException(status_code=400, detail="The GitHub owner or repository name is invalid.")
    slug = f"{owner}/{repository}"
    return owner, repository, f"https://github.com/{slug}"


def _github_json(response: httpx.Response) -> dict[str, Any]:
    if not response.is_success:
        detail = "GitHub request failed."
        try:
            data = response.json()
            if isinstance(data, dict) and isinstance(data.get("message"), str):
                detail = data["message"]
        except ValueError:
            pass
        if response.status_code == 404:
            raise HTTPException(status_code=404, detail="Repository not found or private — add a read-only token.")
        if response.status_code == 403 and (
            response.headers.get("x-ratelimit-remaining") == "0" or "rate limit" in detail.lower()
        ):
            raise HTTPException(status_code=429, detail="GitHub API rate limit reached. Add a read-only token or try later.")
        if response.status_code in {401, 403}:
            raise HTTPException(status_code=response.status_code, detail="GitHub rejected access. Check the repository and read-only token.")
        raise HTTPException(status_code=502, detail=f"GitHub request failed (HTTP {response.status_code}): {detail}")
    try:
        data = response.json()
    except ValueError as error:
        raise HTTPException(status_code=502, detail="GitHub returned invalid JSON.") from error
    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="GitHub returned an unexpected response.")
    return data


async def _github_get(client: httpx.AsyncClient, url: str, **kwargs: Any) -> httpx.Response:
    try:
        return await client.get(url, **kwargs)
    except httpx.TimeoutException as error:
        raise HTTPException(status_code=504, detail="GitHub request timed out. Try again or use the browser fallback.") from error
    except httpx.RequestError as error:
        raise HTTPException(status_code=502, detail="GitHub could not be reached. Try the browser fallback.") from error


def _repository_symbols_and_imports(path: str, content: str) -> tuple[list[dict[str, Any]], list[str], str | None]:
    symbols: list[dict[str, Any]] = []
    imports: list[str] = []
    syntax_error: str | None = None
    if path.endswith(".py"):
        try:
            tree = ast.parse(content)
        except SyntaxError as error:
            syntax_error = f"{error.msg} (line {error.lineno})"
            return symbols, imports, syntax_error
        for item in ast.walk(tree):
            if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                symbols.append({
                    "name": item.name,
                    "kind": "class" if isinstance(item, ast.ClassDef) else "function",
                    "file": path,
                    "line": item.lineno,
                })
            elif isinstance(item, ast.Import):
                imports.extend(alias.name for alias in item.names)
            elif isinstance(item, ast.ImportFrom):
                if item.level:
                    parent = path.split("/")[:-1]
                    for _ in range(max(0, item.level - 1)):
                        if parent:
                            parent.pop()
                    module = (item.module or "").replace(".", "/")
                    imports.append(posixpath.normpath(posixpath.join("/".join(parent), module)).lstrip("./"))
                elif item.module:
                    imports.append(item.module)
    else:
        for match in re.finditer(
            r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)"
            r"|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*"
            r"(?:async\s*)?(?:function\b|\([^;\n]*=>|[A-Za-z_$][\w$]*\s*=>)",
            content,
            re.MULTILINE,
        ):
            name = match.group(1) or match.group(2)
            symbols.append({
                "name": name,
                "kind": "class" if re.search(r"\bclass\b", match.group(0)) else "function",
                "file": path,
                "line": content.count("\n", 0, match.start()) + 1,
            })
        import_patterns = (
            r"\b(?:import|export)\s+(?:[^;\n]*?\s+from\s+)?['\"]([^'\"]+)['\"]",
            r"\bimport\s*\(\s*['\"]([^'\"]+)['\"]\s*\)",
        )
        for pattern in import_patterns:
            imports.extend(re.findall(pattern, content))
    return symbols, list(dict.fromkeys(imports)), syntax_error


def _resolve_repository_import(source: str, imported: str, known_paths: set[str]) -> str | None:
    if imported.startswith("."):
        base = posixpath.normpath(posixpath.join(posixpath.dirname(source), imported))
    elif "/" in imported:
        base = posixpath.normpath(imported)
    elif source.endswith(".py"):
        base = imported.replace(".", "/")
    else:
        return None
    candidates = [base]
    for extension in (".py", ".js", ".jsx", ".ts", ".tsx"):
        candidates.append(base + extension)
    for extension in (".js", ".jsx", ".ts", ".tsx"):
        candidates.append(posixpath.join(base, "index" + extension))
    candidates.append(posixpath.join(base, "__init__.py"))
    for candidate in candidates:
        if candidate in known_paths:
            return candidate
    suffix_matches = [path for path in known_paths if any(path.endswith("/" + candidate) for candidate in candidates)]
    return sorted(suffix_matches)[0] if suffix_matches else None


@router.post("/codebase/scan")
@router.post("/api/codebase/scan")
async def scan_github_repository(request: GitHubScanRequest) -> dict[str, Any]:
    owner, repository, canonical_url = _github_repository(request.repo_url)
    api_base = f"https://api.github.com/repos/{quote(owner)}/{quote(repository)}"
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    token = (request.token or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"

    async with httpx.AsyncClient(timeout=httpx.Timeout(18.0, connect=5.0), headers=headers) as client:
        metadata_response = await _github_get(client, api_base)
        metadata = _github_json(metadata_response)
        branch = request.branch.strip() or str(metadata.get("default_branch") or "")
        if not branch:
            raise HTTPException(status_code=502, detail="GitHub did not report a default branch for this repository.")
        tree_response = await _github_get(
            client,
            f"{api_base}/git/trees/{quote(branch, safe='')}?recursive=1",
        )
        tree = _github_json(tree_response)
        source_entries = [
            item for item in tree.get("tree", [])
            if isinstance(item, dict)
            and item.get("type") == "blob"
            and isinstance(item.get("path"), str)
            and Path(item["path"]).suffix.lower() in {".py", ".js", ".jsx", ".ts", ".tsx"}
            and isinstance(item.get("size", 0), int)
            and item.get("size", 0) <= 180_000
        ]
        entries = source_entries[:120]
        if not entries:
            raise HTTPException(status_code=422, detail="No supported Python, JavaScript, or TypeScript source files were found.")

        semaphore = asyncio.Semaphore(8)
        source_by_path: dict[str, str] = {}

        async def fetch_source(entry: dict[str, Any]) -> None:
            path = entry["path"]
            branch_path = quote(branch, safe="/")
            file_path = "/".join(quote(part, safe="") for part in path.split("/"))
            raw_url = f"https://raw.githubusercontent.com/{owner}/{repository}/{branch_path}/{file_path}"
            async with semaphore:
                try:
                    raw_response = await client.get(raw_url)
                except httpx.RequestError:
                    raw_response = None
                if raw_response is not None and raw_response.is_success:
                    source_by_path[path] = raw_response.text
                    return
                contents_response = await _github_get(
                    client,
                    f"{api_base}/contents/{file_path}",
                    params={"ref": branch},
                )
                contents = _github_json(contents_response)
                if contents.get("encoding") == "base64" and isinstance(contents.get("content"), str):
                    try:
                        source_by_path[path] = base64.b64decode(contents["content"]).decode("utf-8")
                    except (ValueError, UnicodeDecodeError):
                        return

        await asyncio.gather(*(fetch_source(entry) for entry in entries))

    if not source_by_path:
        raise HTTPException(status_code=422, detail="GitHub returned no readable source files.")

    files: list[dict[str, Any]] = []
    symbols: list[dict[str, Any]] = []
    imports_by_path: dict[str, list[str]] = {}
    for path, content in source_by_path.items():
        file_symbols, imports, syntax_error = _repository_symbols_and_imports(path, content)
        symbols.extend(file_symbols)
        imports_by_path[path] = imports
        files.append({
            "path": path,
            "name": Path(path).name,
            "loc": len(content.splitlines()),
            "symbol_count": len(file_symbols),
            "symbols": file_symbols,
            "imports": imports,
            "syntax_error": syntax_error,
            "syntax_status": "error" if syntax_error else "checked" if path.endswith(".py") else "unverified",
        })

    known_paths = set(source_by_path)
    edges: list[dict[str, str]] = []
    for source_path, imports in imports_by_path.items():
        for imported in imports:
            target = _resolve_repository_import(source_path, imported, known_paths)
            if target and target != source_path and not any(
                edge["source"] == source_path and edge["target"] == target for edge in edges
            ):
                edges.append({"source": source_path, "target": target})

    incoming: dict[str, list[str]] = {path: [] for path in known_paths}
    outgoing: dict[str, list[str]] = {path: [] for path in known_paths}
    for edge in edges:
        outgoing[edge["source"]].append(edge["target"])
        incoming[edge["target"]].append(edge["source"])

    nodes: list[dict[str, Any]] = []
    for item in files:
        path = item["path"]
        visited: set[str] = set()
        pending = list(incoming[path])
        while pending:
            dependent = pending.pop()
            if dependent in visited:
                continue
            visited.add(dependent)
            pending.extend(incoming[dependent])
        nodes.append({
            **item,
            "id": path,
            "status": "error" if item["syntax_error"] else "unchanged",
            "syntax_errors": 1 if item["syntax_error"] else 0,
            "imported_by": sorted(incoming[path]),
            "dependency_count": len(item["imports"]),
            "dependent_count": len(incoming[path]),
            "impact": min(100, max(1, round((len(visited) + 1) / max(len(files), 1) * 100))),
            "weight": min(100, max(8, item["loc"])),
        })

    return {
        "source": "github",
        "repo_url": canonical_url,
        "repo": f"{owner}/{repository}",
        "branch": branch,
        "filesMapped": len(nodes),
        "truncated": bool(tree.get("truncated")) or len(source_entries) > len(entries),
        "bugs": sum(node["syntax_errors"] for node in nodes),
        "nodes": nodes,
        "edges": edges,
        "files": files,
        "symbols": symbols,
        "stats": {
            "files": len(files),
            "symbols": len(symbols),
            "syntax_errors": sum(bool(item["syntax_error"]) for item in files),
            "syntax_checked": sum(item["syntax_status"] == "checked" for item in files),
            "syntax_unsupported": sum(item["syntax_status"] == "unverified" for item in files),
        },
        "issues": [],
        "warning": (
            "The scanner indexed the first 120 source files. Python files are AST-checked; "
            "JavaScript and TypeScript syntax is indexed but not parser-validated."
            if bool(tree.get("truncated")) or len(source_entries) > len(entries)
            else "Python files are AST-checked; JavaScript and TypeScript syntax is indexed but not parser-validated."
        ),
    }


@router.get("/api/codebase/search")
async def codebase_search(q: str = "") -> dict[str, Any]:
    graph = _project_graph()
    query = q.strip().lower()
    if not query:
        return {"matches": [], "stats": graph["stats"]}
    file_matches = [
        {"kind": "file", **item}
        for item in graph["files"]
        if query in item["path"].lower() or any(query in imported.lower() for imported in item["imports"])
    ]
    symbol_matches = [
        {"kind": item["kind"], **item}
        for item in graph["symbols"]
        if query in item["name"].lower() or query in item["file"].lower()
    ]
    return {"matches": (file_matches + symbol_matches)[:100], "stats": graph["stats"]}


@router.get("/api/codebase/source")
async def codebase_source(path: str) -> dict[str, Any]:
    allowed_roots = [
        (PROJECT_ROOT / "backend" / "app").resolve(),
        (PROJECT_ROOT / "frontend" / "src").resolve(),
    ]
    candidate = (PROJECT_ROOT / path).resolve()
    if not any(candidate == root or root in candidate.parents for root in allowed_roots):
        raise HTTPException(status_code=400, detail="Source path is outside the indexed project folders.")
    if candidate.suffix.lower() not in {".py", ".js", ".jsx", ".ts", ".tsx"} or not candidate.is_file():
        raise HTTPException(status_code=404, detail="Indexed source file not found.")
    try:
        content = candidate.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise HTTPException(status_code=422, detail=f"Could not read source file: {error}") from error
    return {"path": path, "content": content}


@router.post("/api/codebase/validate")
async def validate_code(request: CodeValidationRequest) -> dict[str, Any]:
    suffix = Path(request.path).suffix.lower()
    if suffix in {".jsx", ".tsx"}:
        return {
            "valid": None,
            "errors": [],
            "method": "unsupported-jsx",
            "message": "JSX/TSX syntax parsing is unavailable; no syntax verdict was produced.",
        }
    errors = []
    if suffix == ".py":
        try:
            ast.parse(request.content)
        except SyntaxError as error:
            errors.append({
                "line": error.lineno,
                "column": error.offset,
                "message": error.msg,
            })
    else:
        delimiter_error = _delimiter_syntax_error(request.content)
        if delimiter_error:
            errors.append(delimiter_error)
    return {"valid": not errors, "errors": errors, "method": "python-ast" if suffix == ".py" else "delimiter-check"}


@router.post("/memories/search")
@router.post("/api/memories/search")
async def search_memories(request: MemorySearchRequest) -> dict[str, Any]:
    service_url = os.getenv("HINDSIGHT_URL", "").rstrip("/")
    api_key = os.getenv("HINDSIGHT_API_KEY", "")
    warning = None
    if service_url:
        try:
            async with httpx.AsyncClient(timeout=12) as client:
                response = await client.post(
                    f"{service_url}/memories/search",
                    json=request.model_dump(),
                    headers={"Authorization": f"Bearer {api_key}"} if api_key else {},
                )
                response.raise_for_status()
                result = response.json()
                if not isinstance(result, dict):
                    raise ValueError("Hindsight returned a non-object search response.")
                records = result.get("results", result.get("memories", []))
                if not isinstance(records, list):
                    raise ValueError("Hindsight returned a non-list memory result.")
                return {**result, "source": "hindsight", "synthetic": False, "results": records}
        except (httpx.HTTPError, ValueError) as error:
            warning = f"Hindsight is unavailable: {error}"
    else:
        warning = "Hindsight is not configured; showing isolated synthetic demo memories."

    query_terms = set(re.findall(r"[a-z0-9]+", request.query.lower()))
    results = []
    for item in _DEMO_MEMORY:
        if request.filters and item["kind"] not in request.filters:
            continue
        item_terms = set(re.findall(r"[a-z0-9]+", item["text"].lower()))
        overlap = len(query_terms & item_terms)
        if overlap or not query_terms:
            results.append({**item, "score": round(overlap / max(len(query_terms), 1), 2), "synthetic": True})
    results.sort(key=lambda item: item["score"], reverse=True)
    return {"source": "demo", "synthetic": True, "warning": warning, "results": results[:20]}
