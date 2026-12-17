import os
import subprocess
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from github import Auth, Github
from github.ContentFile import ContentFile
from github.GithubException import GithubException
from requests.exceptions import RequestException

from app.config import PROJECT_ROOT
from app.models import PRResponse, Scenario, TriageDecision, VerificationResult


class GitHubClientError(RuntimeError):
    pass


@dataclass(frozen=True)
class LocalCommit:
    sha: str | None
    author: str | None
    authored_at: str | None
    changed_files: list[str]
    evidence: str


def read_latest_commit(scenario: Scenario, project_root: Path = PROJECT_ROOT) -> LocalCommit:
    try:
        sha_result = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=project_root,
            capture_output=True,
            text=True,
            check=False,
        )
    except FileNotFoundError as error:
        raise GitHubClientError("Git was not found on PATH.") from error

    if sha_result.returncode != 0:
        return LocalCommit(
            sha=None,
            author=None,
            authored_at=None,
            changed_files=[],
            evidence="The local checkout has no commit at HEAD.",
        )

    search_pattern = (
        r"coupon_code\.upper\(\)"
        if scenario == "hotfix"
        else r"return price \* 10|return 0"
    )
    culprit_result = subprocess.run(
        [
            "git",
            "log",
            "-1",
            "--format=%H%x00%an%x00%aI",
            "-G",
            search_pattern,
            "--",
            "backend/app/demo_service.py",
        ],
        cwd=project_root,
        capture_output=True,
        text=True,
        check=False,
    )
    if culprit_result.returncode != 0:
        raise GitHubClientError(f"Git could not inspect local history: {culprit_result.stderr.strip()}")
    if not culprit_result.stdout.strip():
        return LocalCommit(
            sha=None,
            author=None,
            authored_at=None,
            changed_files=[],
            evidence=f"No commit matching the {scenario} fault was found in local history.",
        )

    sha, separator, remainder = culprit_result.stdout.strip().partition("\x00")
    author, author_separator, authored_at = remainder.partition("\x00")
    if not separator or not author_separator:
        raise GitHubClientError("Git returned malformed commit metadata.")
    changed_files_result = subprocess.run(
        ["git", "show", "--format=", "--name-only", sha],
        cwd=project_root,
        capture_output=True,
        text=True,
        check=False,
    )
    if changed_files_result.returncode != 0:
        raise GitHubClientError(f"Git could not read files from {sha}: {changed_files_result.stderr.strip()}")
    changed_files = [
        path
        for path in changed_files_result.stdout.splitlines()
        if path.startswith("backend/app/") and path.endswith(".py")
    ]
    visible_changed_files = changed_files[:8]
    if len(changed_files) > 8:
        visible_changed_files.append(f"+{len(changed_files) - 8} more")
    return LocalCommit(
        sha=sha[:7],
        author=author,
        authored_at=authored_at,
        changed_files=visible_changed_files,
        evidence=f"Matched the {scenario} fault pattern in local Git history.",
    )


def _local_response(incident_id: str, verification: VerificationResult) -> PRResponse:
    patch_path = PROJECT_ROOT / "incidents" / f"{incident_id}.patch"
    try:
        patch_path.parent.mkdir(parents=True, exist_ok=True)
        patch_path.write_text(verification.unified_diff, encoding="utf-8")
    except OSError as error:
        raise GitHubClientError(f"Could not save the local patch: {error}") from error
    return PRResponse(
        mode="local",
        branch=None,
        url=None,
        message=(
            "Local Git Mode. No remote PR was opened. The verified patch was saved to "
            f"{patch_path.relative_to(PROJECT_ROOT)}."
        ),
    )


def open_pull_request(
    incident_id: str,
    scenario: Scenario,
    decision: TriageDecision,
    verification: VerificationResult,
) -> PRResponse:
    token = os.getenv("GITHUB_TOKEN")
    repository_name = os.getenv("GITHUB_REPO")
    if not token or not repository_name:
        return _local_response(incident_id, verification)

    try:
        github = Github(auth=Auth.Token(token))
        repository = github.get_repo(repository_name)
        base_branch = repository.default_branch
        base_commit = repository.get_branch(base_branch).commit.sha
        remote_files: dict[str, ContentFile | None] = {}
        for path in verification.candidate_files:
            try:
                remote_file = repository.get_contents(path, ref=base_commit)
            except GithubException as error:
                if error.status != 404:
                    raise
                if verification.base_files[path]:
                    raise GitHubClientError(
                        f"GitHub is missing {path}, which exists in the verified local base."
                    ) from error
                remote_files[path] = None
            else:
                if isinstance(remote_file, list):
                    raise GitHubClientError(f"GitHub returned a directory for {path}.")
                remote_content = remote_file.decoded_content.decode("utf-8").replace("\r\n", "\n")
                if remote_content != verification.base_files[path]:
                    raise GitHubClientError(
                        f"{path} differs from the verified local base. Re-run the incident against the current branch."
                    )
                remote_files[path] = remote_file

        branch = f"patchline/{incident_id.lower()}-{uuid4().hex[:6]}"
        repository.create_git_ref(ref=f"refs/heads/{branch}", sha=base_commit)

        for path, content in verification.candidate_files.items():
            remote_file = remote_files[path]
            if remote_file is None:
                repository.create_file(
                    path=path,
                    message=f"Patchline {incident_id}: add verified fixture",
                    content=content,
                    branch=branch,
                )
            else:
                repository.update_file(
                    path=path,
                    message=f"Patchline {incident_id}: {decision.strategy.lower()}",
                    content=content,
                    sha=remote_file.sha,
                    branch=branch,
                )

        action = "revert recommendation" if scenario == "rollback" else "verified hotfix"
        pull_request = repository.create_pull(
            title=f"{incident_id}: {action}",
            body=(
                f"Patchline prepared this {action} for `{incident_id}`.\n\n"
                f"**Root cause:** {decision.root_cause}\n\n"
                f"**Verification:** pytest failed before the change and passed after it.\n\n"
                "This pull request was opened after human approval. It has not been merged."
            ),
            head=branch,
            base=base_branch,
            draft=False,
        )
        return PRResponse(
            mode="github",
            branch=branch,
            url=pull_request.html_url,
            message="Pull request opened after approval. It has not been merged.",
        )
    except GithubException as error:
        raise GitHubClientError(f"GitHub request failed ({error.status}): {error.data}") from error
    except RequestException as error:
        raise GitHubClientError(f"GitHub could not be reached: {error}") from error
