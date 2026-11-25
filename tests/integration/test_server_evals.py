"""The eval routes: a profile over a dataset as a job, and the runs it keeps."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from tests.integration.server_support import (
    evaluate,
    finished,
    server_env,
)


def test_eval_run_and_history(client: TestClient) -> None:
    body = evaluate(client, {"strategy": "rules", "cases": ["small-digital-form"]})
    assert body["passed"] and body["cases"][0]["metrics"]["f1"] == 1.0
    runs = client.get("/api/eval/runs").json()
    assert runs[0]["name"] == body["name"]
    assert (
        client.get(f"/api/eval/runs/{body['name']}").json()["cases"][0]["id"]
        == "small-digital-form"
    )
    assert client.get("/api/eval/runs/..%2F..%2Fsecret").status_code == 404
    json.dumps(runs)

    # The run kept each case's extraction report, so the Runs page can draw it on the page.
    case = client.get(f"/api/eval/runs/{body['name']}/cases/small-digital-form")
    assert case.status_code == 200, case.text
    kept = case.json()
    assert kept["input"] == body["cases"][0]["input"]
    assert kept["pages"] and kept["pages"][0]["width"] > 0
    assert any(f["bbox"] for f in kept["report"]["fields"])
    missing = client.get(f"/api/eval/runs/{body['name']}/cases/..%2F..%2Fsecret")
    assert missing.status_code == 404


def test_eval_with_profile_and_tunables_records_config(client: TestClient) -> None:
    body = evaluate(
        client,
        {
            "profile": "offline.yaml",
            "cases": ["small-digital-form"],
            "overrides": {"ocr.dpi": 150, "pipeline.max_review_rounds": None},
            "label": "low dpi",
        },
    )
    assert body["config"]["name"] == "Offline"
    assert body["config"]["overrides"] == {"ocr.dpi": 150}
    assert body["config"]["label"] == "low dpi"
    case = body["cases"][0]
    assert case["ops"]["cost"]["usd"] == 0.0
    assert case["review_quality"]["silent_errors"] == 0
    run = client.get("/api/eval/runs").json()[0]
    assert run["config"]["label"] == "low dpi" and run["usd"] == 0.0
    bad = client.post("/api/eval", json={"overrides": {"vlm.api_key_env": "PATH"}})
    assert bad.status_code == 400
    sneaky = client.post("/api/eval", json={"overrides": {"tracing": "../evals/suite.yaml"}})
    assert sneaky.status_code == 400
    typo = client.post("/api/eval", json={"cases": ["small-digtal-form"]})
    assert typo.status_code == 400 and "small-digtal-form" in typo.text


def test_evaluations_run_on_the_job_queue_with_unique_names(client: TestClient) -> None:
    body = {"profile": "offline.yaml", "cases": ["small-digital-form"]}
    first, second = evaluate(client, body), evaluate(client, body)
    assert first["name"] != second["name"]
    evals = [job for job in client.get("/api/jobs").json()["jobs"] if job["kind"] == "eval"]
    assert {job["name"] for job in evals} == {first["name"], second["name"]}
    assert all(job["progress"] == "case 1 of 1: small-digital-form" for job in evals)


def test_an_eval_keeps_the_reports_folder_it_started_with(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The Settings page can move the reports folder while an eval runs: the run stays whole."""
    from agentic_extractor.evaluation import run_suite as real

    def moved_mid_run(*args: Any, **kwargs: Any) -> Any:
        server_env(client).set("AGX_REPORTS_DIR", str(project / "moved"))
        return real(*args, **kwargs)

    monkeypatch.setattr("agentic_extractor.server.routes.evals.run_suite", moved_mid_run)
    run = evaluate(client, {"profile": "offline.yaml", "cases": ["small-digital-form"]})
    first = project / "evals" / "reports" / run["name"]
    assert (first / "eval_results.json").exists()
    assert (first / "outputs" / "small-digital-form.report.json").exists()
    assert not (project / "moved").exists()


def test_a_case_of_a_run_still_going_is_shown_without_its_results_file(
    client: TestClient, project: Path
) -> None:
    """While an eval runs, its case reports exist before eval_results.json does."""
    run = evaluate(client, {"dataset_file": "smoke.yaml", "strategy": "rules"})
    run_dir = project / "evals" / "reports" / run["name"]
    (run_dir / "eval_results.json").unlink()
    case = client.get(f"/api/eval/runs/{run['name']}/cases/small-digital-form")
    assert case.status_code == 200, case.text


def test_an_eval_that_fails_or_is_cancelled_leaves_no_run_folder(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Its case reports were written as it went: they go with it, so the Runs page never lists a
    run with no results."""
    from agentic_extractor.server.routes import evals as route

    def half_then_fail(*_: Any, outputs_dir: Path, **__: Any) -> Any:
        outputs_dir.mkdir(parents=True)
        (outputs_dir / "small-digital-form.report.json").write_text("{}", encoding="utf-8")
        raise RuntimeError("the server stopped")

    monkeypatch.setattr(route, "run_suite", half_then_fail)
    resp = client.post("/api/eval", json={"strategy": "rules", "cases": ["small-digital-form"]})
    assert resp.status_code == 202, resp.text
    assert finished(client, resp.json())["status"] == "failed"
    assert not list((project / "evals" / "reports").glob("app-*"))


@pytest.mark.parametrize("repeats", [0, 21, "two"])
def test_an_eval_asks_for_a_bounded_number_of_repeats(client: TestClient, repeats: Any) -> None:
    resp = client.post("/api/eval", json={"strategy": "rules", "repeats": repeats})
    assert resp.status_code == 422 and "repeats" in resp.text


def test_an_eval_with_repeats_keeps_each_and_lists_them(client: TestClient) -> None:
    run = evaluate(client, {"strategy": "rules", "cases": ["small-digital-form"], "repeats": 2})
    [case] = run["cases"]
    assert case["repeats"] == 2 and len(case["per_repeat"]) == 2 and case["summary"]["identical"]
    [listed] = [r for r in client.get("/api/eval/runs").json() if r["name"] == run["name"]]
    assert listed["repeats"] == 2 and listed["all_critical_right"] == {"right": 2, "of": 2}
    assert listed["critical_accuracy"] == 1.0
    assert listed["cases"][0]["repeats"] == 2 and listed["cases"][0]["all_critical_right"] == 2


def test_each_repeat_of_a_case_has_its_own_report(client: TestClient) -> None:
    """`?repeat=k` (1-based, as `per_repeat` numbers them): that repeat's report; without it,
    the repeat the case shows; 404 for a repeat it did not run, 422 out of the bounds."""
    run = evaluate(client, {"strategy": "rules", "cases": ["small-digital-form"], "repeats": 2})
    url = f"/api/eval/runs/{run['name']}/cases/small-digital-form"
    shown = client.get(url)
    assert shown.status_code == 200
    for k in (1, 2):
        each = client.get(url, params={"repeat": k})
        assert each.status_code == 200 and each.json()["report"]["fields"]
    assert client.get(url, params={"repeat": 3}).status_code == 404
    assert client.get(url, params={"repeat": 0}).status_code == 422
    assert client.get(url, params={"repeat": 21}).status_code == 422
    once = evaluate(client, {"strategy": "rules", "cases": ["small-digital-form"]})
    one_url = f"/api/eval/runs/{once['name']}/cases/small-digital-form"
    assert client.get(one_url, params={"repeat": 1}).status_code == 200  # a run of one repeat
    assert client.get(one_url, params={"repeat": 2}).status_code == 404


@pytest.mark.parametrize("text", ["{not json", "[1, 2]", '{"fields": []}'])
def test_a_damaged_or_partial_case_report_is_a_404_not_a_500(
    client: TestClient, project: Path, text: str
) -> None:
    run = evaluate(client, {"strategy": "rules", "cases": ["small-digital-form"]})
    results = project / "evals" / "reports" / run["name"] / "eval_results.json"
    data = json.loads(results.read_text(encoding="utf-8"))
    data["config"].pop("dataset_file", None)  # so the document is found from the report only
    results.write_text(json.dumps(data), encoding="utf-8")
    report = results.parent / "outputs" / "small-digital-form.report.json"
    report.write_text(text, encoding="utf-8")
    resp = client.get(f"/api/eval/runs/{run['name']}/cases/small-digital-form")
    assert resp.status_code == 404, resp.text


def test_repeats_that_read_the_same_share_one_file_and_each_is_still_served(
    client: TestClient, project: Path
) -> None:
    run = evaluate(client, {"strategy": "rules", "cases": ["small-digital-form"], "repeats": 3})
    outputs = project / "evals" / "reports" / run["name"] / "outputs"
    assert sorted(p.name for p in outputs.iterdir()) == [
        "small-digital-form.r1.output.json",
        "small-digital-form.r1.report.json",
    ]  # offline repeats read the same: one set of files
    url = f"/api/eval/runs/{run['name']}/cases/small-digital-form"
    for k in (None, 1, 2, 3):
        resp = client.get(url, params={} if k is None else {"repeat": k})
        assert resp.status_code == 200 and resp.json()["report"]["fields"], k


@pytest.mark.parametrize("text", ["{half written", "[1, 2]"])
def test_a_run_whose_results_cannot_be_read_is_a_404_not_a_500(
    client: TestClient, project: Path, text: str
) -> None:
    run = evaluate(client, {"strategy": "rules", "cases": ["small-digital-form"]})
    results = project / "evals" / "reports" / run["name"] / "eval_results.json"
    results.write_text(text, encoding="utf-8")
    assert client.get(f"/api/eval/runs/{run['name']}").status_code == 404
    case = client.get(f"/api/eval/runs/{run['name']}/cases/small-digital-form")
    assert case.status_code == 404
    assert client.get("/api/eval/runs").status_code == 200  # the listing skips it


def test_an_eval_whose_pdf_is_missing_is_refused_naming_it_relative_to_the_project(
    client: TestClient, project: Path
) -> None:
    """The client is told which file is missing, and no folder of the server's machine."""
    (project / "data" / "DataExtractionSmallForTest.pdf").unlink()
    resp = client.post("/api/eval", json={"strategy": "rules", "cases": ["small-digital-form"]})
    assert resp.status_code == 400, resp.text
    detail = resp.json()["detail"]
    assert "DataExtractionSmallForTest.pdf" in detail
    assert str(project) not in detail and str(project.resolve()) not in detail
    assert str(project).replace("\\", "/") not in detail
