from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

IncidentCategory = Literal[
    "DATABASE",
    "NETWORK",
    "APPLICATION",
    "AUTHENTICATION",
    "PERFORMANCE",
    "UNKNOWN",
    "AMBIGUOUS",
]
ActionStatus = Literal["Suggested", "Attempted", "Successful", "Verified"]
MemoryFilter = Literal[
    "Historical Incidents",
    "Failed Attempts",
    "Verified Fixes",
    "Prevention Strategies",
    "Organizational Lessons",
]


class LifecycleRecord(BaseModel):
    incident_info: dict[str, object] = Field(default_factory=dict)
    root_cause: dict[str, object] = Field(default_factory=dict)
    evidence: list[dict[str, object]] = Field(default_factory=list)
    failed_attempts: list[dict[str, object]] = Field(default_factory=list)
    successful_resolutions: list[dict[str, object]] = Field(default_factory=list)
    verified_resolutions: list[dict[str, object]] = Field(default_factory=list)
    prevention: list[dict[str, object]] = Field(default_factory=list)
    lessons_learned: list[dict[str, object]] = Field(default_factory=list)
    source_ids: list[str] = Field(default_factory=list)


class IncidentLifecycleResponse(BaseModel):
    incident_id: str
    lifecycle: LifecycleRecord
    synthetic: bool


class IncidentAction(BaseModel):
    action_id: str
    recommendation: str
    status: ActionStatus = "Suggested"
    timestamps: dict[ActionStatus, datetime] = Field(default_factory=dict)
    notes: list[str] = Field(default_factory=list)


class ActionListResponse(BaseModel):
    incident_id: str
    actions: list[IncidentAction] = Field(default_factory=list)


class ActionCreateRequest(BaseModel):
    recommendation: str = Field(min_length=3, max_length=1000)


class ActionUpdateRequest(BaseModel):
    status: ActionStatus
    note: str | None = Field(default=None, max_length=2000)


class LogAnalysisRequest(BaseModel):
    logs: str = Field(min_length=1, max_length=100_000)
    incident_id: str | None = None
    use_model: bool = False


class MemorySearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    filters: list[MemoryFilter] = Field(default_factory=list)


class RepositoryScanRequest(BaseModel):
    repo: str = Field(min_length=1, max_length=300)
    branch: str = Field(default="", max_length=200)
    token: str | None = Field(default=None, max_length=500)


class CodeValidationRequest(BaseModel):
    path: str = Field(min_length=1, max_length=500)
    content: str = Field(max_length=500_000)


class GitHubScanRequest(BaseModel):
    repo_url: str = Field(min_length=1, max_length=500)
    branch: str = Field(default="", max_length=200)
    token: str | None = Field(default=None, max_length=500)
