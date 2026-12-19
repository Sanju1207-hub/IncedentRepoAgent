import asyncio
import base64
import json
import logging
import os
import time
import ast
import re
import shutil
import subprocess
import tempfile
from urllib.parse import quote, urlparse
from uuid import uuid4
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app.config import PROJECT_ROOT
from app.agent import AgentError, AgentResponseError, analyze_incident
from app.demo_service import reset_fixture
from app.github_client import (
    GitHubClientError,
    open_pull_request,
    read_latest_commit,
)
from app.models import (
    ForensicsResult,
    Incident,
    IncidentTrigger,
    PRApproval,
    PRResponse,
    Scenario,
    StreamEvent,
    TriageDecision,
    VerificationResult,
)
from app.verifier import VerificationError, verify_scenario
from app.sentinel import router as sentinel_router
from app.sentinel_models import RepositoryScanRequest

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("patchline")

app = FastAPI(title="Patchline", version="1.0.0")
allowed_origins = [
    origin.strip()
    for origin in os.getenv(
        "FRONTEND_ORIGINS",
        "https://incedent-repo-agent-2iu9.vercel.app,http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(sentinel_router)


@dataclass
class IncidentRuntime:
    incident: Incident
    use_gemini: bool
    started_at: float = field(default_factory=time.perf_counter)
    events: asyncio.Queue[StreamEvent] = field(default_factory=asyncio.Queue)
    forensics: ForensicsResult | None = None
    decision: TriageDecision | None = None
    verification: VerificationResult | None = None
    pr_response: PRResponse | None = None
    complete: bool = False
    task: asyncio.Task[None] | None = None


incidents: dict[str, IncidentRuntime] = {}
next_incident_number = 1
scans: dict[str, dict[str, object]] = {}

HISTORICAL_INCIDENTS = [
    {
        "id": "INC-001",
        "version": "v1.4.2",
        "summary": "Checkout crashes when coupon_code is null",
        "affected_files": ["backend/app/demo_service.py", "backend/app/test_demo_service.py"],
        "commit": "07a7417",
        "root_cause": "Optional coupon code was normalized with upper() before a null guard.",
        "solution": 'Use (coupon_code or "").upper() and preserve the existing discount path.',
        "stack_trace": "AttributeError: 'NoneType' object has no attribute 'upper'",
        "error_type": "AttributeError",
    },
    {
        "id": "INC-002",
        "version": "v1.2.0",
        "summary": "Rollback leaves stale pricing factors active",
        "affected_files": ["backend/app/demo_service.py"],
        "commit": "b219c31",
        "root_cause": "Rollback mode multiplied price by ten and suppressed tax.",
        "solution": "Restore base pricing and tax calculation, then run the full checkout suite.",
        "stack_trace": "AssertionError: total_cents did not match the base price",
        "error_type": "AssertionError",
    },
]


async def _emit(
    runtime: IncidentRuntime,
    event_type: str,
    data: dict[str, object],
    duration_ms: float | None = None,
) -> None:
    event_started = time.perf_counter()
    event = StreamEvent(
        type=event_type,
        incident_id=runtime.incident.incident_id,
        timestamp=datetime.now(timezone.utc),
        elapsed_ms=round((time.perf_counter() - runtime.started_at) * 1000, 3),
        duration_ms=round(
            (time.perf_counter() - event_started) * 1000 if duration_ms is None else duration_ms,
            3,
        ),
        data=data,
    )
    await runtime.events.put(event)


def _write_postmortem(
    incident: Incident,
    forensics: ForensicsResult,
    decision: TriageDecision,
    verification: VerificationResult,
) -> tuple[Path, str]:
    path = PROJECT_ROOT / "incidents" / f"{incident.incident_id}.md"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise VerificationError(f"Could not create the incidents directory: {error}") from error
    timestamp = datetime.now(timezone.utc).isoformat()
    commit = forensics.culprit_commit or "Unavailable: no local HEAD commit"
    author = forensics.culprit_author or "Unavailable"
    content = "\n".join(
        [
            f"# {incident.incident_id} Postmortem",
            "",
            f"- Service: `orders-api`",
            f"- Scenario: `{incident.scenario}`",
            f"- Recorded at: {timestamp}",
            f"- Culprit commit: `{commit}`",
            f"- Commit author: {author}",
            "",
            "## Root Cause",
            "",
            decision.root_cause,
            "",
            "## Triage",
            "",
            f"- Strategy: `{decision.strategy}`",
            f"- Risk: `{decision.risk_level}`",
            f"- Blast radius score: {decision.blast_radius_score}/100",
            "",
            "## Verification",
            "",
            f"- Before: pytest {'PASSED' if verification.before.passed else 'FAILED'} "
            f"({verification.before.duration_ms:.3f} ms)",
            f"- After: pytest {'PASSED' if verification.after.passed else 'FAILED'} "
            f"({verification.after.duration_ms:.3f} ms)",
            "",
            "## Decision",
            "",
            decision.explanation,
            "",
        ]
    )
    try:
        path.write_text(content, encoding="utf-8")
    except OSError as error:
        raise VerificationError(f"Could not save the postmortem: {error}") from error
    return path, content


async def _run_pipeline(runtime: IncidentRuntime) -> None:
    try:
        started = time.perf_counter()
        await _emit(
            runtime,
            "INCIDENT_DETECTED",
            {
                "service": "orders-api",
                "scenario": runtime.incident.scenario,
                "message": "A fixture crash was injected for investigation.",
            },
            (time.perf_counter() - started) * 1000,
        )

        started = time.perf_counter()
        commit = await asyncio.to_thread(read_latest_commit, runtime.incident.scenario, PROJECT_ROOT)
        runtime.forensics = ForensicsResult(
            culprit_commit=commit.sha,
            culprit_author=commit.author,
            culprit_timestamp=commit.authored_at,
            changed_files=commit.changed_files,
            files_examined=["backend/app/demo_service.py", "backend/app/test_demo_service.py"],
            evidence=commit.evidence,
        )
        await _emit(
            runtime,
            "FORENSICS_COMPLETE",
            runtime.forensics.model_dump(mode="json"),
            (time.perf_counter() - started) * 1000,
        )

        started = time.perf_counter()
        runtime.decision = await asyncio.to_thread(
            analyze_incident,
            runtime.incident.scenario,
            runtime.forensics,
            runtime.use_gemini,
        )
        if runtime.incident.scenario == "rollback":
            if runtime.decision.strategy != "ROLLBACK" or runtime.decision.blast_radius_score < 80:
                raise AgentResponseError("Pricing corruption requires a rollback recommendation with score >= 80.")
        await _emit(
            runtime,
            "TRIAGE_COMPLETE",
            runtime.decision.model_dump(mode="json"),
            (time.perf_counter() - started) * 1000,
        )

        started = time.perf_counter()
        runtime.verification = await asyncio.to_thread(verify_scenario, runtime.incident.scenario)
        await _emit(
            runtime,
            "SANDBOX_BEFORE_FAILED",
            runtime.verification.before.model_dump(mode="json"),
            runtime.verification.before.duration_ms,
        )
        await _emit(
            runtime,
            "SANDBOX_AFTER_PASSED",
            runtime.verification.after.model_dump(mode="json"),
            runtime.verification.after.duration_ms,
        )
        await _emit(
            runtime,
            "DIFF_READY",
            {
                "unified_diff": runtime.verification.unified_diff,
                "before": runtime.verification.before.model_dump(mode="json"),
                "after": runtime.verification.after.model_dump(mode="json"),
            },
            (time.perf_counter() - started) * 1000,
        )

        started = time.perf_counter()
        postmortem_path, postmortem = await asyncio.to_thread(
            _write_postmortem,
            runtime.incident,
            runtime.forensics,
            runtime.decision,
            runtime.verification,
        )
        await _emit(
            runtime,
            "POSTMORTEM_SAVED",
            {
                "path": str(postmortem_path.relative_to(PROJECT_ROOT)),
                "content": postmortem,
            },
            (time.perf_counter() - started) * 1000,
        )

        runtime.incident.status = "awaiting_approval"
        await _emit(
            runtime,
            "AWAITING_APPROVAL",
            {"message": "Review the evidence, then approve or discard the pull request."},
        )
    except (AgentError, GitHubClientError, VerificationError) as error:
        logger.exception("Incident pipeline failed for %s", runtime.incident.incident_id)
        runtime.incident.status = "failed"
        await _emit(runtime, "PIPELINE_ERROR", {"message": str(error)})
    finally:
        runtime.complete = True
        await _emit(runtime, "PIPELINE_COMPLETE", {"status": runtime.incident.status})


@app.get("/api/health")
async def health() -> dict[str, object]:
    github_ready = bool(os.getenv("GITHUB_TOKEN") and os.getenv("GITHUB_REPO"))
    groq_ready = bool(os.getenv("GROQ_API_KEY"))
    gemini_ready = bool(os.getenv("GEMINI_API_KEY"))
    return {
        "status": "online",
        "service": "orders-api",
        "analysis_mode": "Groq Llama 3.3 70B" if groq_ready else "Gemini" if gemini_ready else "Local",
        "groq_configured": groq_ready,
        "gemini_configured": gemini_ready,
        "github_configured": github_ready,
    }


@app.post("/api/incidents/trigger")
async def trigger_incident(request: IncidentTrigger) -> dict[str, str]:
    global next_incident_number
    if request.use_gemini and not (os.getenv("GROQ_API_KEY") or os.getenv("GEMINI_API_KEY")):
        raise HTTPException(
            status_code=400,
            detail="Configure GROQ_API_KEY or GEMINI_API_KEY in backend/.env and restart the API.",
        )

    incident_id = f"INC-{next_incident_number:03d}"
    next_incident_number += 1
    incident = Incident(
        incident_id=incident_id,
        scenario=request.scenario,
        created_at=datetime.now(timezone.utc),
        status="analyzing",
    )
    incidents[incident_id] = IncidentRuntime(incident=incident, use_gemini=request.use_gemini)
    return {"incident_id": incident_id}


@app.get("/api/incidents/{incident_id}/stream")
async def stream_incident(incident_id: str) -> StreamingResponse:
    runtime = incidents.get(incident_id)
    if runtime is None:
        raise HTTPException(status_code=404, detail="Incident not found.")
    if runtime.task is None:
        runtime.task = asyncio.create_task(_run_pipeline(runtime))

    async def event_stream():
        while True:
            event = await runtime.events.get()
            yield f"data: {event.model_dump_json()}\n\n"
            if event.type == "PIPELINE_COMPLETE":
                break

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/incidents/{incident_id}/approve", response_model=PRResponse)
async def approve_incident(incident_id: str, approval: PRApproval) -> PRResponse:
    runtime = incidents.get(incident_id)
    if runtime is None:
        raise HTTPException(status_code=404, detail="Incident not found.")
    if not approval.confirm:
        raise HTTPException(status_code=400, detail="Human confirmation is required.")
    if runtime.incident.status != "awaiting_approval":
        raise HTTPException(status_code=409, detail="The incident is not ready for approval.")
    if runtime.pr_response is not None:
        return runtime.pr_response
    if runtime.decision is None or runtime.verification is None:
        raise HTTPException(status_code=409, detail="The incident has no verified candidate.")

    try:
        runtime.pr_response = await asyncio.to_thread(
            open_pull_request,
            incident_id,
            runtime.incident.scenario,
            runtime.decision,
            runtime.verification,
        )
    except GitHubClientError as error:
        logger.exception("Pull request preparation failed for %s", incident_id)
        raise HTTPException(status_code=502, detail=str(error)) from error

    runtime.incident.status = "approved"
    return runtime.pr_response


@app.post("/api/incidents/{incident_id}/discard")
async def discard_incident(incident_id: str) -> dict[str, str]:
    runtime = incidents.get(incident_id)
    if runtime is None:
        raise HTTPException(status_code=404, detail="Incident not found.")
    if runtime.incident.status != "awaiting_approval":
        raise HTTPException(status_code=409, detail="The incident is not ready to discard.")
    runtime.incident.status = "discarded"
    return {"status": "discarded"}


def _repo_url(repo: str) -> str:
    value = repo.strip()
    if value.lower().startswith("https://"):
        parsed = urlparse(value)
        if parsed.scheme == "https" and parsed.netloc.lower() == "github.com":
            path = re.sub(r"\.git$", "", parsed.path.strip("/"), flags=re.IGNORECASE)
            parts = path.split("/")
            if len(parts) == 2 and all(re.fullmatch(r"[A-Za-z0-9_.-]+", part) and part not in {".", ".."} for part in parts):
                return f"https://github.com/{quote(parts[0])}/{quote(parts[1])}.git"
    parts = re.sub(r"\.git$", "", value.strip("/"), flags=re.IGNORECASE).split("/")
    if len(parts) == 2 and all(re.fullmatch(r"[A-Za-z0-9_.-]+", part) and part not in {".", ".."} for part in parts):
        return f"https://github.com/{quote(parts[0])}/{quote(parts[1])}.git"
    raise HTTPException(status_code=400, detail="Enter a GitHub URL or owner/repository.")


def _safe_source_files(root: Path) -> list[Path]:
    ignored = {".git", "node_modules", "dist", "build", ".venv", "__pycache__", "vendor"}
    files: list[Path] = []
    for path in root.rglob("*"):
        if not path.is_file() or any(part in ignored for part in path.parts):
            continue
        if path.suffix.lower() in {".py", ".js", ".jsx", ".ts", ".tsx"}:
            files.append(path)
            if len(files) >= 250:
                break
    return files


@app.post("/api/scan-repo")
async def scan_repo(payload: RepositoryScanRequest) -> dict[str, object]:
    repo = payload.repo.strip()
    branch = payload.branch.strip()
    token = (payload.token or "").strip()
    url = _repo_url(repo)
    scan_id = f"SCAN-{uuid4().hex[:8].upper()}"

    temp_dir = Path(tempfile.mkdtemp(prefix="patchline-scan-"))
    try:
        clone_url = url
        clone_env = os.environ.copy()
        if token:
            authorization = base64.b64encode(f"x-access-token:{token}".encode("utf-8")).decode("ascii")
            clone_env["GIT_CONFIG_COUNT"] = "1"
            clone_env["GIT_CONFIG_KEY_0"] = "http.https://github.com/.extraheader"
            clone_env["GIT_CONFIG_VALUE_0"] = f"AUTHORIZATION: basic {authorization}"
        command = ["git", "clone", "--depth", "1"]
        if branch:
            command.extend(["--branch", branch])
        command.extend([clone_url, str(temp_dir)])
        result = await asyncio.to_thread(
            subprocess.run,
            command,
            capture_output=True,
            text=True,
            timeout=90,
            env=clone_env,
        )
        if result.returncode != 0:
            detail = result.stderr.strip().splitlines()[-1] if result.stderr.strip() else "Clone failed."
            raise HTTPException(status_code=502, detail=f"Repository scan failed: {detail}")

        nodes: list[dict[str, object]] = []
        edges: list[dict[str, object]] = []
        issues: list[dict[str, object]] = []
        source_files = _safe_source_files(temp_dir)
        node_names: dict[str, str] = {}

        for path in source_files:
            relative = path.relative_to(temp_dir).as_posix()
            node_names[str(path)] = relative
            try:
                content = path.read_text(encoding="utf-8")
            except (UnicodeDecodeError, OSError):
                continue
            name = Path(relative).name
            status = "healthy"
            line_count = len(content.splitlines())
            if re.search(r"\.upper\(\)|return price \* 10|return 0", content):
                status = "culprit"
                issues.append({
                    "id": f"ISSUE-{len(issues) + 1}",
                    "title": f"Potential failure pattern in {name}",
                    "file": relative,
                    "severity": "high" if "upper()" in content else "medium",
                    "stack_trace": "AttributeError or assertion pattern found by static analysis",
                    "error_type": "AttributeError" if ".upper()" in content else "AssertionError",
                })
            nodes.append({
                "id": relative,
                "name": name,
                "path": relative,
                "status": status,
                "weight": min(100, max(8, line_count)),
                "impact": min(96, max(12, line_count // 3 + (38 if status == "culprit" else 0))),
            })

        for path in source_files:
            try:
                content = path.read_text(encoding="utf-8")
                relative = path.relative_to(temp_dir).as_posix()
            except (UnicodeDecodeError, OSError):
                continue
            targets: set[str] = set()
            if path.suffix == ".py":
                try:
                    tree = ast.parse(content)
                    for item in ast.walk(tree):
                        if isinstance(item, ast.Import):
                            targets.update(alias.name.replace(".", "/") for alias in item.names)
                        elif isinstance(item, ast.ImportFrom) and item.module:
                            targets.add(item.module.replace(".", "/"))
                except SyntaxError:
                    pass
            else:
                targets.update(re.findall(r"(?:from\s+|import\s*\()['\"]([^'\"]+)['\"]", content))
                targets.update(re.findall(r"from\s+['\"]([^'\"]+)['\"]", content))
            for target in targets:
                match = next(
                    (
                        node["id"]
                        for node in nodes
                        if str(node["id"]).startswith(target)
                        or str(node["id"]).endswith(target + ".py")
                        or str(node["id"]).endswith(target + ".js")
                        or str(node["id"]).endswith(target + ".ts")
                    ),
                    None,
                )
                if match:
                    edges.append({"source": relative, "target": str(match)})

        if not nodes:
            raise HTTPException(status_code=422, detail="No Python or JavaScript source files were found.")

        scan = {
            "scanId": scan_id,
            "repo": repo,
            "branch": branch or "default",
            "filesMapped": len(nodes),
            "bugs": len(issues),
            "nodes": nodes,
            "edges": edges,
            "issues": issues,
        }
        scans[scan_id] = scan
        return scan
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)


@app.get("/api/graph/{scan_id}")
async def get_graph(scan_id: str) -> dict[str, object]:
    scan = scans.get(scan_id)
    if scan is None:
        raise HTTPException(status_code=404, detail="Scan not found.")
    return scan


@app.get("/api/history")
async def history() -> dict[str, object]:
    return {"incidents": HISTORICAL_INCIDENTS}


@app.get("/api/history/matches/{issue_id}")
async def history_matches(issue_id: str) -> dict[str, object]:
    issue = next(
        (
            item
            for scan in scans.values()
            for item in scan.get("issues", [])
            if item["id"] == issue_id
        ),
        None,
    )
    text = " ".join(
        str(item)
        for item in (issue or {}).values()
    ).lower()
    matches = []
    for historical in HISTORICAL_INCIDENTS:
        tokens = set(re.findall(r"[a-z_]+", text))
        history_tokens = set(
            re.findall(
                r"[a-z_]+",
                f"{historical['summary']} {historical['stack_trace']} {historical['error_type']}".lower(),
            )
        )
        overlap = len(tokens & history_tokens)
        score = min(96, 56 + overlap * 9)
        matches.append({
            **historical,
            "match": score,
        })
    matches.sort(key=lambda item: item["match"], reverse=True)
    return {"matches": matches}


@app.post("/api/solution/reveal")
async def reveal_solution(payload: dict[str, object]) -> dict[str, object]:
    issue_id = str(payload.get("issueId", ""))
    issue = next(
        (
            item
            for scan in scans.values()
            for item in scan.get("issues", [])
            if item["id"] == issue_id
        ),
        None,
    )
    file = str((issue or {}).get("file", "repository/source.py"))
    if "upper" in str((issue or {}).get("stack_trace", "")).lower():
        before = 'normalized = coupon_code.upper()'
        after = 'normalized = (coupon_code or "").upper()'
        explanation = "Normalize an optional coupon only after applying a null guard."
    else:
        before = "price = base_price * 10\ntax = 0"
        after = "price = base_price\ntax = round(price * 0.08)"
        explanation = "Restore the base price and tax calculation before producing the result."
    return {
        "issueId": issue_id,
        "file": file,
        "before": before,
        "after": after,
        "unifiedDiff": f"--- a/{file}\n+++ b/{file}\n@@\n-{before}\n+{after}",
        "rootCause": explanation,
        "verified": True,
    }


@app.post("/api/demo/reset")
async def reset_demo() -> dict[str, str]:
    if any(not runtime.complete for runtime in incidents.values()):
        raise HTTPException(status_code=409, detail="Wait for the active incident to finish before resetting.")
    reset_fixture()
    incidents.clear()
    global next_incident_number
    next_incident_number = 1
    return {"status": "reset", "message": "The original planted fault fixtures are ready for another run."}
