import asyncio
import json
import logging
import os
import time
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

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("patchline")

app = FastAPI(title="Patchline", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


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
    return {
        "status": "online",
        "service": "orders-api",
        "analysis_mode": "Gemini" if os.getenv("GEMINI_API_KEY") else "Local",
        "gemini_configured": bool(os.getenv("GEMINI_API_KEY")),
        "github_configured": github_ready,
    }


@app.post("/api/incidents/trigger")
async def trigger_incident(request: IncidentTrigger) -> dict[str, str]:
    global next_incident_number
    if request.use_gemini and not os.getenv("GEMINI_API_KEY"):
        raise HTTPException(
            status_code=400,
            detail="GEMINI_API_KEY is missing. Add it to backend/.env and restart the API.",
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


@app.post("/api/demo/reset")
async def reset_demo() -> dict[str, str]:
    if any(not runtime.complete for runtime in incidents.values()):
        raise HTTPException(status_code=409, detail="Wait for the active incident to finish before resetting.")
    reset_fixture()
    incidents.clear()
    global next_incident_number
    next_incident_number = 1
    return {"status": "reset", "message": "The original planted fault fixtures are ready for another run."}
