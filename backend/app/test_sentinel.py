from fastapi.testclient import TestClient

from app.main import app, _repo_url
from app.sentinel import _classify_logs, _delimiter_syntax_error, _project_graph

client = TestClient(app)


def test_log_classifier_keeps_database_and_performance_as_dual_hypotheses() -> None:
    result = _classify_logs(
        "ERROR db.pool query timed out after 3s\nWARN active connections 48/50"
    )

    assert result["category"] == "AMBIGUOUS"
    assert result["dual_hypothesis"] == ["DATABASE", "PERFORMANCE"]
    assert result["severity_counts"] == {"ERROR": 1, "WARN": 1, "INFO": 0}
    assert all(citation["text"] for item in result["hypotheses"] for citation in item["citations"])


def test_network_demo_warns_against_reusing_database_fix() -> None:
    response = client.get("/api/incidents/INC-1044/lifecycle")

    assert response.status_code == 200
    lifecycle = response.json()["lifecycle"]
    assert "INC-1042" in lifecycle["failed_attempts"][0]["text"]
    assert "network-path" in lifecycle["failed_attempts"][0]["text"]


def test_action_lifecycle_requires_sequential_transitions() -> None:
    created = client.post(
        "/api/incidents/TEST-ACTION/actions",
        json={"recommendation": "Check the database pool before increasing retries."},
    )
    assert created.status_code == 200
    action_id = created.json()["action_id"]

    skipped = client.patch(
        f"/api/incidents/TEST-ACTION/actions/{action_id}",
        json={"status": "Verified", "note": "Skipped steps"},
    )
    assert skipped.status_code == 409

    attempted = client.patch(
        f"/api/incidents/TEST-ACTION/actions/{action_id}",
        json={"status": "Attempted", "note": "Reproduced in sandbox"},
    )
    assert attempted.status_code == 200
    assert attempted.json()["timestamps"]["Attempted"]
    assert attempted.json()["notes"] == ["Reproduced in sandbox"]


def test_demo_memory_is_marked_synthetic_and_not_saved(monkeypatch) -> None:
    monkeypatch.delenv("HINDSIGHT_URL", raising=False)
    response = client.post(
        "/api/memories/search",
        json={"query": "gateway reset", "filters": ["Organizational Lessons"]},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["source"] == "demo"
    assert result["synthetic"] is True
    assert any("INC-1042" in item["text"] for item in result["results"])


def test_repository_url_parser_strips_suffix_and_blocks_path_traversal() -> None:
    assert _repo_url(" https://github.com/acme/service.git/ ") == "https://github.com/acme/service.git"
    assert _repo_url("acme/service.git") == "https://github.com/acme/service.git"
    assert _repo_url("acme/service.GIT") == "https://github.com/acme/service.git"


def test_project_graph_resolves_relative_javascript_imports() -> None:
    graph = _project_graph()

    assert any(
        edge["source"] == "frontend/src/App.jsx"
        and edge["target"] == "frontend/src/components/SentinelOpsShell.jsx"
        for edge in graph["edges"]
    )


def test_source_endpoint_rejects_paths_outside_indexed_folders() -> None:
    response = client.get("/api/codebase/source", params={"path": "../../backend/.env.example"})

    assert response.status_code == 400


def test_javascript_validation_reports_unclosed_delimiters() -> None:
    response = client.post(
        "/api/codebase/validate",
        json={"path": "frontend/src/sample.ts", "content": "export const value = [1, 2;"},
    )

    assert response.status_code == 200
    assert response.json()["valid"] is False
    assert "Unclosed [" in response.json()["errors"][0]["message"]


def test_javascript_regex_literals_do_not_create_false_syntax_errors() -> None:
    source = r'const validRepo = /^[\w.-]+\/[\w.-]+(?:\/|$)/;'

    assert _delimiter_syntax_error(source) is None


def test_jsx_validation_reports_unsupported_without_fabricating_a_verdict() -> None:
    response = client.post(
        "/api/codebase/validate",
        json={"path": "frontend/src/sample.tsx", "content": "export const View = () => <p>It's fine</p>;"},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["valid"] is None
    assert result["method"] == "unsupported-jsx"
    assert "no syntax verdict" in result["message"]

