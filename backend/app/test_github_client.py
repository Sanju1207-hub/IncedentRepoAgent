from types import SimpleNamespace

import pytest

import app.github_client as github_client
from app.github_client import GitHubClientError
from app.models import TriageDecision, VerificationResult, VerificationRun


def test_approval_rejects_remote_changes_before_creating_a_branch(monkeypatch) -> None:
    repository = SimpleNamespace(default_branch="main")
    repository.get_branch = lambda branch: SimpleNamespace(commit=SimpleNamespace(sha="base-sha"))
    repository.get_contents = lambda path, ref: SimpleNamespace(
        decoded_content=b"changed remotely",
        sha="file-sha",
    )
    repository.create_git_ref = lambda **kwargs: pytest.fail("A branch must not be created for stale evidence.")

    class FakeGithub:
        def __init__(self, auth) -> None:
            pass

        def get_repo(self, name):
            return repository

    monkeypatch.setattr(github_client, "Github", FakeGithub)
    monkeypatch.setenv("GITHUB_TOKEN", "test-token")
    monkeypatch.setenv("GITHUB_REPO", "owner/repo")

    run = VerificationRun(
        passed=True,
        return_code=0,
        stdout="",
        stderr="",
        duration_ms=1,
    )
    verification = VerificationResult(
        before=run,
        after=run,
        unified_diff="verified diff",
        base_files={"backend/app/demo_service.py": "verified base"},
        candidate_files={"backend/app/demo_service.py": "candidate"},
    )
    decision = TriageDecision(
        root_cause="The fixture changed.",
        culprit_commit=None,
        risk_level="LOW",
        blast_radius_score=1,
        strategy="HOTFIX",
        explanation="The verified base is stale.",
        fixed_code="",
        regression_test="",
    )

    with pytest.raises(GitHubClientError, match="differs from the verified local base"):
        github_client.open_pull_request("INC-001", "hotfix", decision, verification)
