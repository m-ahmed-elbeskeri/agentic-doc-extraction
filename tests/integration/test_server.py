"""REST API used by the web app (FastAPI TestClient, offline strategy)."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from agentic_extractor.server import create_app

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def project(tmp_path: Path) -> Path:
    """A throwaway copy of the project data so dataset writes don't touch the repo."""
    for name in ("configs", "evals"):
        shutil.copytree(ROOT / name, tmp_path / name, ignore=shutil.ignore_patterns("reports"))
    (tmp_path / "data").mkdir()
    shutil.copy(ROOT / "data" / "DataExtractionSmallForTest.pdf", tmp_path / "data")
    shutil.copy(ROOT / "data" / "DataExtraction.pdf", tmp_path / "data")
    return tmp_path


@pytest.fixture
def client(project: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(project / ".cache" / "ocr"))
    monkeypatch.setenv("AGX__VLM__CACHE_DIR", "")
    # The Settings API writes folder variables straight into os.environ; registering them
    # here makes monkeypatch remove them after each test, so one test's folders never leak.
    for name in (
        "AGX_DATA_DIR",
        "AGX_SUITE",
        "AGX_CONFIGS_DIR",
        "AGX_REPORTS_DIR",
        "AGX__VLM__HANDOFF_DIR",
    ):
        monkeypatch.delenv(name, raising=False)
    return TestClient(create_app(project))


def extract_small(client: TestClient) -> dict[str, Any]:
    resp = client.post(
        "/api/extract", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "offline.yaml"}
    )
    assert resp.status_code == 200, resp.text
    body: dict[str, Any] = resp.json()
    return body


def test_meta(client: TestClient) -> None:
    meta = client.get("/api/meta").json()
    offline = next(p for p in meta["profiles"] if p["file"] == "offline.yaml")
    assert offline["name"] == "Offline" and offline["strategy"] == "rules"
    assert offline["values"]["ocr.dpi"] == 200
    assert {t["key"] for t in meta["tunables"]} >= {"vlm.model", "pipeline.max_review_rounds"}
    tracing = next(t for t in meta["tunables"] if t["key"] == "tracing")
    assert {"value": "tracing-phoenix.yaml", "label": "Phoenix"} in tracing["options"]
    assert "DataExtraction.pdf" in meta["samples"]
    assert meta["template"]["id"] == "aj_bell_bare_trust"


def test_extract_sample_scores_against_golden_and_serves_pages(client: TestClient) -> None:
    body = extract_small(client)
    assert body["validation"]["valid"]
    assert body["golden"]["case_id"] == "small-digital-form"
    assert body["golden"]["metrics"]["f1"] == 1.0
    assert body["report"]["strategy"] == "rules"
    page = client.get(f"/api/runs/{body['run_id']}/pages/1")
    assert page.status_code == 200
    assert page.content.startswith(b"\x89PNG")
    assert client.get(f"/api/runs/{body['run_id']}/pages/9").status_code == 404


def test_upload_and_bad_input(client: TestClient, project: Path) -> None:
    pdf = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    ok = client.post(
        "/api/extract",
        files={"file": ("mine.pdf", pdf, "application/pdf")},
        data={"strategy": "rules"},
    )
    assert ok.status_code == 200
    assert ok.json()["golden"]["case_id"] == "small-digital-form"  # matched by content hash
    bad = client.post("/api/extract", files={"file": ("x.pdf", b"hello", "application/pdf")})
    assert bad.status_code == 400
    assert client.post("/api/extract", data={"sample": "../secrets.pdf"}).status_code == 404
    assert (
        client.post(
            "/api/extract", data={"sample": "DataExtraction.pdf", "profile": "../x.yaml"}
        ).status_code
        == 400
    )


def test_validate_reports_both_validators(client: TestClient) -> None:
    resp = client.post(
        "/api/validate",
        json={
            "document": {
                "nominated_bank_account": {"sort_code": "010203"},
                "donor_details": {"title": "Sir"},
            }
        },
    )
    body = resp.json()
    assert not body["valid"]
    assert {e["source"] for e in body["errors"]} == {"json-schema", "pydantic"}


def test_dataset_listing_detail_and_add(client: TestClient, project: Path) -> None:
    listing = client.get("/api/dataset").json()
    ids = {c["id"] for c in listing["cases"]}
    assert {"full-scanned-form", "small-digital-form"} <= ids
    full = next(c for c in listing["cases"] if c["id"] == "full-scanned-form")
    assert full["pages"] == 8 and full["fields"] == 47

    detail = client.get("/api/dataset/full-scanned-form").json()
    assert "trustee_details[0].title" in detail["annotations"]
    assert client.get("/api/documents/DataExtraction.pdf/pages/2").content.startswith(b"\x89PNG")

    run = extract_small(client)
    created = client.post(
        "/api/dataset",
        json={"case_id": "copy-of-small", "run_id": run["run_id"], "document": run["document"]},
    )
    assert created.status_code == 200, created.text
    assert (project / "evals" / "golden" / "copy-of-small.golden.json").exists()
    assert "id: copy-of-small" in (project / "evals" / "suite.yaml").read_text("utf-8")
    dup = client.post(
        "/api/dataset",
        json={"case_id": "copy-of-small", "run_id": run["run_id"], "document": run["document"]},
    )
    assert dup.status_code == 409

    invalid = client.put(
        "/api/dataset/copy-of-small", json={"document": {"donor_details": {"deceased": "no"}}}
    )
    assert invalid.status_code == 422


def test_eval_run_and_history(client: TestClient) -> None:
    resp = client.post("/api/eval", json={"strategy": "rules", "cases": ["small-digital-form"]})
    assert resp.status_code == 200, resp.text
    body = resp.json()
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
    resp = client.post(
        "/api/eval",
        json={
            "profile": "offline.yaml",
            "cases": ["small-digital-form"],
            "overrides": {"ocr.dpi": 150, "pipeline.max_review_rounds": None},
            "label": "low dpi",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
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


def test_env_listing_masks_and_edit_is_local_only(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-abcdefghijklmnop")
    listing = client.get("/api/env").json()
    anthropic = next(v for v in listing["vars"] if v["name"] == "ANTHROPIC_API_KEY")
    assert anthropic["set"] and anthropic["preview"] == "sk-a...op"
    assert "abcdefgh" not in json.dumps(listing)
    assert not listing["editable"]  # the test client is not a loopback address
    assert client.put("/api/env/OPENAI_API_KEY", json={"value": "x"}).status_code == 403

    monkeypatch.setenv("AGX_ENV_EDIT", "1")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    ok = client.put("/api/env/OPENAI_API_KEY", json={"value": "sk-test-123456789", "persist": True})
    assert ok.status_code == 200
    assert "OPENAI_API_KEY=sk-test-123456789" in (project / ".env").read_text(encoding="utf-8")
    cleared = client.put("/api/env/OPENAI_API_KEY", json={"value": None, "persist": True})
    assert not next(v for v in cleared.json()["vars"] if v["name"] == "OPENAI_API_KEY")["set"]
    assert "OPENAI_API_KEY" not in (project / ".env").read_text(encoding="utf-8")
    assert client.put("/api/env/PATH", json={"value": "x"}).status_code == 400


def test_folders_can_be_changed_from_settings(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AGX_ENV_EDIT", "1")
    monkeypatch.delenv("AGX_DATA_DIR", raising=False)
    listing = client.get("/api/env").json()
    data = next(v for v in listing["vars"] if v["name"] == "AGX_DATA_DIR")
    assert data["group"] == "Paths" and not data["set"] and data["exists"]
    assert Path(data["effective"]) == (project / "data").resolve()

    # A folder that does not exist is refused; an existing one applies to the next request.
    missing = client.put("/api/env/AGX_DATA_DIR", json={"value": "nowhere"})
    assert missing.status_code == 400 and "does not exist" in missing.json()["detail"]
    other = project / "other-pdfs"
    other.mkdir()
    shutil.copy(project / "data" / "DataExtractionSmallForTest.pdf", other / "only-one.pdf")
    assert client.put("/api/env/AGX_DATA_DIR", json={"value": "other-pdfs"}).status_code == 200
    assert client.get("/api/meta").json()["samples"] == ["only-one.pdf"]

    # A reports folder may be new: it is created when a run is saved.
    moved = client.put("/api/env/AGX_REPORTS_DIR", json={"value": "runs-elsewhere"})
    assert moved.status_code == 200
    # Only the baselines (kept beside the suite file) are listed until a run is saved there.
    assert all(r["name"].startswith("baseline:") for r in client.get("/api/eval/runs").json())
    assert client.put("/api/env/AGX_SUITE", json={"value": "configs"}).status_code == 400


def test_extraction_as_a_job(client: TestClient) -> None:
    # Bad input is refused when the job is submitted, not later inside it.
    assert client.post("/api/jobs", data={"sample": "missing.pdf"}).status_code == 404
    assert client.post("/api/jobs", data={}).status_code == 400

    submitted = client.post(
        "/api/jobs", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "offline.yaml"}
    )
    assert submitted.status_code == 202, submitted.text
    job = submitted.json()
    assert job["status"] in ("queued", "running", "done") and job["status_url"].endswith(job["id"])

    deadline = time.time() + 60
    while True:
        status = client.get(f"/api/jobs/{job['id']}").json()
        if status["status"] in ("done", "failed") or time.time() > deadline:
            break
        time.sleep(0.1)
    assert status["status"] == "done", status
    assert status["result"]["golden"]["metrics"]["f1"] == 1.0
    assert status["filename"] == "DataExtractionSmallForTest.pdf"

    listing = client.get("/api/jobs").json()
    assert listing["jobs"][0]["id"] == job["id"] and "result" not in listing["jobs"][0]
    assert listing["stats"]["done"] >= 1
    assert client.get("/api/jobs/nope").status_code == 404


def test_several_datasets_can_be_listed_shown_and_evaluated(
    client: TestClient, project: Path
) -> None:
    (project / "evals" / "notes.yaml").write_text("just: a config, not a suite\n", encoding="utf-8")
    listing = client.get("/api/datasets").json()
    files = [d["file"] for d in listing]
    assert files[0] == "suite.yaml" and listing[0]["default"]  # the default comes first
    assert "smoke.yaml" in files and "notes.yaml" not in files  # non-suites are skipped
    smoke = client.get("/api/dataset", params={"suite": "smoke.yaml"}).json()
    assert smoke["file"] == "smoke.yaml" and [c["id"] for c in smoke["cases"]] == [
        "small-digital-form"
    ]
    assert client.get("/api/dataset/small-digital-form?suite=smoke.yaml").status_code == 200
    assert client.get("/api/dataset/full-scanned-form?suite=smoke.yaml").status_code == 404
    for bad in ("../configs/offline.yaml", "missing.yaml"):
        assert client.get("/api/dataset", params={"suite": bad}).status_code == 404

    resp = client.post("/api/eval", json={"suite": "smoke.yaml", "strategy": "rules"})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["suite"] == "smoke" and body["config"]["dataset"] == "smoke.yaml"
    assert [c["id"] for c in body["cases"]] == ["small-digital-form"]
    assert client.get("/api/eval/runs").json()[0]["suite"] == "smoke"
    assert client.post("/api/eval", json={"suite": "nope.yaml"}).status_code == 404


def test_datasets_can_be_created_edited_and_deleted(client: TestClient, project: Path) -> None:
    listing = {d["file"]: d for d in client.get("/api/datasets").json()}
    default = listing["suite.yaml"]
    assert default["cases"] == 2 and default["pages"] == 9 and default["fields"] > 47

    pool = {c["id"]: c for c in client.get("/api/datasets/cases").json()}
    assert set(pool["small-digital-form"]["datasets"]) == {"suite.yaml", "smoke.yaml"}
    assert "entry" not in pool["small-digital-form"]

    made = client.post(
        "/api/datasets",
        json={"name": "Scans only", "description": "OCR cases", "cases": ["full-scanned-form"]},
    )
    assert made.status_code == 201, made.text
    assert made.json()["file"] == "scans-only.yaml" and made.json()["pages"] == 8
    # It took the default dataset's critical fields and loads as a suite the eval can run.
    detail = client.get("/api/dataset", params={"suite": "scans-only.yaml"}).json()
    assert detail["critical_fields"] and [c["id"] for c in detail["cases"]] == ["full-scanned-form"]
    assert client.post("/api/datasets", json={"name": "Scans only"}).status_code == 409
    assert client.post("/api/datasets", json={"name": "x", "cases": ["nope"]}).status_code == 400

    edited = client.put(
        "/api/datasets/scans-only.yaml",
        json={
            "name": "Both",
            "description": "",
            "critical_fields": ["*.surname"],
            "cases": ["small-digital-form"],
        },
    )
    assert edited.status_code == 200, edited.text
    after = client.get("/api/dataset", params={"suite": "scans-only.yaml"}).json()
    assert after["name"] == "Both" and after["critical_fields"] == ["*.surname"]
    assert [c["id"] for c in after["cases"]] == ["small-digital-form"]

    # Editing the default dataset keeps the comments that explain it.
    suite_file = project / "evals" / "suite.yaml"
    comments = suite_file.read_text(encoding="utf-8").count("#")
    renamed = client.put(
        "/api/datasets/suite.yaml",
        json={
            "name": "renamed",
            "description": default["description"],
            "cases": ["full-scanned-form", "small-digital-form"],
        },
    )
    assert renamed.status_code == 200, renamed.text
    assert suite_file.read_text(encoding="utf-8").count("#") == comments

    assert client.delete("/api/datasets/suite.yaml").status_code == 400
    assert client.delete("/api/datasets/scans-only.yaml").json() == {"deleted": "scans-only.yaml"}
    assert not (project / "evals" / "scans-only.yaml").exists()
    assert (project / "evals" / "golden" / "DataExtraction.golden.json").exists()
    assert client.delete("/api/datasets/scans-only.yaml").status_code == 404
