from types import SimpleNamespace

import pytest

import app.github_client as github_client
from app.github_client import GitHubClientError
from app.models import TriageDecision, VerificationResult, VerificationRun


def test_read_latest_commit_limits_changed_files_to_service_code(monkeypatch, tmp_path) -> None:
    service_files = [f"backend/app/service_{index}.py" for index in range(10)]
    changed_paths = service_files + [
        ".impeccable/surfaces/frontend.md",
        "frontend/src/App.jsx",
        "backend/app/fixture.json",
    ]

    def fake_run(command, **kwargs):
        if command[1] == "rev-parse":
            return SimpleNamespace(returncode=0, stdout="head\n", stderr="")
        if command[1] == "log":
            return SimpleNamespace(
                returncode=0,
                stdout=f"{'a' * 40}\x00author\x002026-12-17T00:00:00+00:00\n",
                stderr="",
            )
        return SimpleNamespace(returncode=0, stdout="\n".join(changed_paths), stderr="")

    monkeypatch.setattr(github_client.subprocess, "run", fake_run)

    commit = github_client.read_latest_commit("hotfix", tmp_path)

    assert commit.changed_files == service_files[:8] + ["+2 more"]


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
