from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

Scenario = Literal["hotfix", "rollback"]
Strategy = Literal["HOTFIX", "ROLLBACK"]
RiskLevel = Literal["LOW", "MEDIUM", "HIGH"]


class Incident(BaseModel):
    incident_id: str
    scenario: Scenario
    created_at: datetime
    status: Literal["analyzing", "awaiting_approval", "approved", "discarded", "failed"]


class IncidentTrigger(BaseModel):
    scenario: Scenario = "hotfix"
    use_gemini: bool = False


class ForensicsResult(BaseModel):
    culprit_commit: str | None
    culprit_author: str | None
    culprit_timestamp: str | None
    changed_files: list[str] = Field(default_factory=list)
    files_examined: list[str] = Field(default_factory=list)
    evidence: str


class TriageDecision(BaseModel):
    root_cause: str
    culprit_commit: str | None
    risk_level: RiskLevel
    blast_radius_score: int = Field(ge=0, le=100)
    strategy: Strategy
    explanation: str
    fixed_code: str
    regression_test: str


class VerificationRun(BaseModel):
    passed: bool
    return_code: int
    stdout: str
    stderr: str
    duration_ms: float


class VerificationResult(BaseModel):
    before: VerificationRun
    after: VerificationRun
    unified_diff: str
    base_files: dict[str, str]
    candidate_files: dict[str, str]


class PRApproval(BaseModel):
    confirm: bool


class PRResponse(BaseModel):
    mode: Literal["github", "local"]
    branch: str | None
    url: str | None
    message: str


class StreamEvent(BaseModel):
    type: str
    incident_id: str
    timestamp: datetime
    elapsed_ms: float
    duration_ms: float
    data: dict[str, object] = Field(default_factory=dict)
