"""REST API used by the web app (FastAPI TestClient, offline strategy)."""

from __future__ import annotations

import json
import os
import shutil
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from agentic_extractor.config import Settings
from agentic_extractor.forms import UnknownForm
from agentic_extractor.server import create_app
from agentic_extractor.server.env import EnvStore
from agentic_extractor.vlm import VlmConfigError
from tests.integration.test_another_form import club_form  # noqa: F401  (a fixture)

ROOT = Path(__file__).resolve().parents[2]


def server_env(client: TestClient) -> EnvStore:
    """The variables the server reads (taken when it started): what tests change, as the
    Settings page would, instead of the process environment."""
    store: EnvStore = client.app.state.context.env  # type: ignore[attr-defined]
    return store


@pytest.fixture
def client(project: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(project / ".cache" / "ocr"))
    monkeypatch.setenv("AGX__VLM__CACHE_DIR", "")
    # A developer's own folder variables must not reach the variables the app takes in.
    for name in (
        "AGX_DATA_DIR",
        "AGX_SUITE",
        "AGX_CONFIGS_DIR",
        "AGX_REPORTS_DIR",
        "AGX__VLM__HANDOFF_DIR",
    ):
        monkeypatch.delenv(name, raising=False)
    with TestClient(create_app(project)) as running:
        yield running


def finished(client: TestClient, job: dict[str, Any], timeout: float = 60) -> dict[str, Any]:
    """Poll a job until it has finished; its last status."""
    deadline = time.time() + timeout
    while True:
        status: dict[str, Any] = client.get(f"/api/jobs/{job['id']}").json()
        if status["status"] in ("done", "failed", "cancelled") or time.time() > deadline:
            return status
        time.sleep(0.05)


def evaluate(client: TestClient, body: dict[str, Any]) -> dict[str, Any]:
    """Queue an eval (POST /api/eval answers 202 with a job) and return the finished run."""
    resp = client.post("/api/eval", json=body)
    assert resp.status_code == 202, resp.text
    status = finished(client, resp.json())
    assert status["status"] == "done", status
    run: dict[str, Any] = status["result"]
    return run


def extract_small(client: TestClient) -> dict[str, Any]:
    resp = client.post(
        "/api/extract", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "offline.yaml"}
    )
    assert resp.status_code == 200, resp.text
    body: dict[str, Any] = resp.json()
    return body


def test_meta(client: TestClient, project: Path) -> None:
    # Profiles that trace on their own: to a known destination, and to one with no profile.
    for name, endpoint in (("traced", "http://localhost:6006/v1/traces"), ("own", "http://x/")):
        (project / "configs" / f"{name}.yaml").write_text(
            f"tracing: {{enabled: true, endpoint: '{endpoint}'}}\n", encoding="utf-8"
        )
    meta = client.get("/api/meta").json()
    offline = next(p for p in meta["profiles"] if p["file"] == "offline.yaml")
    assert offline["name"] == "Offline" and offline["strategy"] == "rules"
    assert offline["values"]["ocr.dpi"] == 200
    assert {t["key"] for t in meta["tunables"]} >= {"vlm.model", "pipeline.max_review_rounds"}
    tracing = next(t for t in meta["tunables"] if t["key"] == "tracing")
    assert {"value": "tracing-phoenix.yaml", "label": "Phoenix"} in tracing["options"]
    # A profile that traces on its own is shown with the destination it sends to (or "off"),
    # never with its own file name, which is no destination.
    profiles = {p["file"]: p for p in meta["profiles"]}
    options = {o["value"] for o in tracing["options"]}
    assert all(p["values"]["tracing"] in options for p in profiles.values() if "values" in p)
    assert profiles["traced.yaml"]["values"]["tracing"] == "tracing-phoenix.yaml"
    assert profiles["own.yaml"]["values"]["tracing"] == "off"
    assert profiles["tracing-phoenix.yaml"]["values"]["tracing"] == "tracing-phoenix.yaml"
    assert "DataExtraction.pdf" in meta["samples"]
    assert meta["default_sample"] == "DataExtraction.pdf"
    assert meta["profile_order"][0] == "offline.yaml"
    model_only = {t["key"] for t in meta["tunables"] if t["model_only"]}
    assert "vlm.model" in model_only and "ocr.dpi" not in model_only
    assert meta["template"]["id"] == "aj_bell_bare_trust"
    groups = meta["template"]["groups"]
    assert groups["donor_details"] == "Donor"
    assert groups["trustee_details[1]"] == "Trustee 2"  # the section's short label
    # The form's own words for field names, which the web app does not hard-code.
    assert meta["template"]["labels"]["not_born_in_uk"] == "Non-UK"
    assert meta["template"]["labels"]["security_questions"] == ""
    assert "uk" in meta["template"]["acronyms"]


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
    # A client's file name that is no file name here (':' on Windows) is made safe.
    odd = client.post(
        "/api/extract",
        files={"file": ('C:scan?<1>"x".pdf', pdf, "application/pdf")},
        data={"strategy": "rules"},
    )
    assert odd.status_code == 200
    saved = [p.name for p in (project / ".cache" / "uploads").glob("*.pdf")]
    assert len(saved) == 2 and all(
        set(n) <= set("abcdefghijklmnopqrstuvwxyz0123456789-_.ABCDEFGHIJKLMNOPQRSTUVWXYZ")
        for n in saved
    )
    bad = client.post("/api/extract", files={"file": ("x.pdf", b"hello", "application/pdf")})
    assert bad.status_code == 400
    assert client.post("/api/extract", data={"sample": "../secrets.pdf"}).status_code == 404
    assert (
        client.post(
            "/api/extract", data={"sample": "DataExtraction.pdf", "profile": "../x.yaml"}
        ).status_code
        == 400
    )


def test_uploads_are_capped_and_old_ones_pruned(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AGX_MAX_UPLOAD_MB", "1")  # read when the app starts
    client = TestClient(create_app(project))
    big = b"%PDF" + b"0" * 2**20  # over the file limit, inside the body margin: read, then refused
    too_big = client.post("/api/extract", files={"file": ("big.pdf", big, "application/pdf")})
    assert too_big.status_code == 413 and "over 1 MB" in too_big.json()["detail"]
    huge = b"%PDF" + b"0" * 3 * 2**20  # its Content-Length alone is refused, before the body
    early = client.post("/api/extract", files={"file": ("huge.pdf", huge, "application/pdf")})
    assert early.status_code == 413 and "upload limit" in early.json()["detail"]
    uploads = project / ".cache" / "uploads"
    uploads.mkdir(parents=True)
    stale = uploads / "old.pdf"
    stale.write_bytes(b"%PDF")
    month_ago = time.time() - 30 * 86400
    os.utime(stale, (month_ago, month_ago))
    pdf = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    ok = client.post("/api/extract", files={"file": ("mine.pdf", pdf, "application/pdf")})
    assert ok.status_code == 200 and not stale.exists()
    assert [p.name.endswith("-mine.pdf") for p in uploads.iterdir()] == [True]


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
        json={
            "case_id": "copy-of-small",
            "run_id": run["run_id"],
            "document": run["document"],
            "dataset_file": "suite.yaml",
        },
    )
    assert created.status_code == 200, created.text
    assert (project / "evals" / "golden" / "copy-of-small.golden.json").exists()
    assert "id: copy-of-small" in (project / "evals" / "suite.yaml").read_text("utf-8")
    dup = client.post(
        "/api/dataset",
        json={
            "case_id": "copy-of-small",
            "run_id": run["run_id"],
            "document": run["document"],
            "dataset_file": "suite.yaml",
        },
    )
    assert dup.status_code == 409

    invalid = client.put(
        "/api/dataset/copy-of-small", json={"document": {"donor_details": {"deceased": "no"}}}
    )
    assert invalid.status_code == 422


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


def test_env_listing_masks_and_edit_is_local_only(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    server_env(client).set("ANTHROPIC_API_KEY", "sk-ant-abcdefghijklmnop")
    listing = client.get("/api/env").json()
    anthropic = next(v for v in listing["vars"] if v["name"] == "ANTHROPIC_API_KEY")
    assert anthropic["set"] and anthropic["preview"] == "...mnop"  # the last four only
    assert "abcdefgh" not in json.dumps(listing)
    assert not listing["editable"]  # the test client is not a loopback address
    assert client.put("/api/env/OPENAI_API_KEY", json={"value": "x"}).status_code == 403

    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("OPENAI_API_KEY", None)
    ok = client.put("/api/env/OPENAI_API_KEY", json={"value": "sk-test-123456789", "persist": True})
    assert ok.status_code == 200
    assert "OPENAI_API_KEY=sk-test-123456789" in (project / ".env").read_text(encoding="utf-8")
    cleared = client.put("/api/env/OPENAI_API_KEY", json={"value": None, "persist": True})
    assert not next(v for v in cleared.json()["vars"] if v["name"] == "OPENAI_API_KEY")["set"]
    assert "OPENAI_API_KEY" not in (project / ".env").read_text(encoding="utf-8")
    assert client.put("/api/env/PATH", json={"value": "x"}).status_code == 400


def test_each_variable_says_whether_this_request_may_change_it(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def editable() -> dict[str, bool]:
        return {v["name"]: v["editable"] for v in client.get("/api/env").json()["vars"]}

    assert not any(editable().values())  # not a loopback client: nothing
    server_env(client).set("AGX_ENV_EDIT", "1")
    allowed = editable()
    assert allowed.pop("AGX_API_TOKEN") is False  # never from the app
    assert all(allowed.values()) and "OPENAI_API_KEY" in allowed


def test_folders_can_be_changed_from_settings(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_DATA_DIR", None)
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


def test_settings_keeps_the_folders_inside_the_project(
    client: TestClient,
    project: Path,
    tmp_path_factory: pytest.TempPathFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unless the server was started with AGX_ALLOW_EXTERNAL_PATHS=1."""
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_ALLOW_EXTERNAL_PATHS", None)
    elsewhere = tmp_path_factory.mktemp("elsewhere")
    for value in (str(elsewhere), "../outside-the-project"):
        refused = client.put("/api/env/AGX_REPORTS_DIR", json={"value": value})
        assert refused.status_code == 400
        assert "inside the project folder" in refused.json()["detail"]
    assert client.put("/api/env/AGX_REPORTS_DIR", json={"value": "evals/runs"}).status_code == 200
    # The switch is not one the app can set.
    sneaky = client.put("/api/env/AGX_ALLOW_EXTERNAL_PATHS", json={"value": "1"})
    assert sneaky.status_code == 400

    server_env(client).set("AGX_ALLOW_EXTERNAL_PATHS", "1")
    allowed = client.put("/api/env/AGX_REPORTS_DIR", json={"value": str(elsewhere)})
    assert allowed.status_code == 200


def test_meta_names_the_folders_relative_to_the_project(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Whatever folder the server runs from, and following a folder moved on Settings."""
    assert client.get("/api/meta").json()["folders"] == {
        "configs_dir": "configs",
        "suite_dir": "evals",
        "reports_dir": "evals/reports",
    }
    shutil.copytree(project / "configs", project / "profiles")
    server_env(client).set("AGX_CONFIGS_DIR", "profiles")
    assert client.get("/api/meta").json()["folders"]["configs_dir"] == "profiles"


@pytest.mark.parametrize("from_root", [True, False])
def test_default_profile_written_from_the_folders_resolves(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch, from_root: bool
) -> None:
    """What the Settings page writes, AGX_CONFIG=<configs_dir>/<file>, is the profile the
    server then uses, whatever folder it runs from."""
    if from_root:
        monkeypatch.chdir(project)
    shutil.copytree(project / "configs", project / "profiles")
    server_env(client).set("AGX_CONFIGS_DIR", "profiles")
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_CONFIG", "")  # restored after the test, whatever the PUT sets
    configs_dir = client.get("/api/meta").json()["folders"]["configs_dir"]
    value = f"{configs_dir}/offline.yaml"
    assert client.put("/api/env/AGX_CONFIG", json={"value": value}).status_code == 200
    run = client.post("/api/extract", data={"sample": "DataExtractionSmallForTest.pdf"})
    assert run.status_code == 200 and run.json()["config"]["name"] == "Offline"
    assert client.get("/api/meta").status_code == 200  # meta reads the default profile too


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

    status = finished(client, job)
    assert status["status"] == "done", status
    assert status["result"]["golden"]["metrics"]["f1"] == 1.0
    assert status["filename"] == "DataExtractionSmallForTest.pdf"

    listing = client.get("/api/jobs").json()
    assert listing["jobs"][0]["id"] == job["id"] and "result" not in listing["jobs"][0]
    assert listing["stats"]["done"] >= 1
    assert client.get("/api/jobs/nope").status_code == 404
    assert client.delete(f"/api/jobs/{job['id']}").status_code == 409  # it has finished
    assert client.delete("/api/jobs/nope").status_code == 404


def test_a_job_can_be_cancelled(project: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """With the one worker busy, a second job is cancelled while queued and never runs."""
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(project / ".cache" / "ocr"))
    app = create_app(project, job_workers=1)
    gate = threading.Event()
    jobs = app.state.context.jobs
    jobs.submit(lambda _: (gate.wait(10), {})[1], {})
    with TestClient(app) as client:
        body = {"profile": "offline.yaml", "cases": ["small-digital-form"]}
        queued = client.post("/api/eval", json=body).json()
        assert queued["status"] == "queued" and queued["position"] == 0
        cancelled = client.delete(f"/api/jobs/{queued['id']}")
        assert cancelled.status_code == 202 and cancelled.json()["status"] == "cancelled"
        assert finished(client, queued)["status"] == "cancelled"
        gate.set()


def test_several_datasets_can_be_listed_shown_and_evaluated(
    client: TestClient, project: Path
) -> None:
    (project / "evals" / "notes.yaml").write_text("just: a config, not a suite\n", encoding="utf-8")
    listing = client.get("/api/datasets").json()
    files = [d["file"] for d in listing]
    assert files[0] == "suite.yaml" and listing[0]["default"]  # the default comes first
    assert "smoke.yaml" in files and "notes.yaml" not in files  # non-suites are skipped
    smoke = client.get("/api/dataset", params={"dataset_file": "smoke.yaml"}).json()
    assert smoke["file"] == "smoke.yaml" and [c["id"] for c in smoke["cases"]] == [
        "small-digital-form"
    ]
    assert client.get("/api/dataset/small-digital-form?dataset_file=smoke.yaml").status_code == 200
    assert client.get("/api/dataset/full-scanned-form?dataset_file=smoke.yaml").status_code == 404
    for bad in ("../configs/offline.yaml", "missing.yaml"):
        assert client.get("/api/dataset", params={"dataset_file": bad}).status_code == 404

    body = evaluate(client, {"dataset_file": "smoke.yaml", "strategy": "rules"})
    assert body["dataset_name"] == "smoke" and body["config"]["dataset_file"] == "smoke.yaml"
    assert [c["id"] for c in body["cases"]] == ["small-digital-form"]
    assert client.get("/api/eval/runs").json()[0]["dataset_name"] == "smoke"
    assert client.post("/api/eval", json={"dataset_file": "nope.yaml"}).status_code == 404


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
    detail = client.get("/api/dataset", params={"dataset_file": "scans-only.yaml"}).json()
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
    after = client.get("/api/dataset", params={"dataset_file": "scans-only.yaml"}).json()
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


def upload_run(client: TestClient, project: Path, as_name: str, *, tweak: bytes = b"") -> Any:
    """Extract an upload of the digital form (``tweak`` appended makes it another file)."""
    pdf = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes() + tweak
    resp = client.post(
        "/api/extract",
        files={"file": (as_name, pdf, "application/pdf")},
        data={"profile": "offline.yaml"},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def add(client: TestClient, run: dict[str, Any], case_id: str, **extra: Any) -> Any:
    """Save ``run`` as a case of the default dataset (or ``dataset_file=`` another)."""
    body = {"case_id": case_id, "run_id": run["run_id"], "document": run["document"]}
    return client.post("/api/dataset", json={"dataset_file": "suite.yaml", **body, **extra})


def test_adding_a_case_checks_everything_before_writing(client: TestClient, project: Path) -> None:
    run = upload_run(client, project, "fresh.pdf")
    suite_before = (project / "evals" / "suite.yaml").read_text(encoding="utf-8")
    assert add(client, run, "small-digital-form").status_code == 409  # id already in the suite
    assert add(client, run, "../escape").status_code == 400
    assert not (project / "data" / "fresh.pdf").exists()  # nothing copied for a refused case
    assert (project / "evals" / "suite.yaml").read_text(encoding="utf-8") == suite_before


def test_a_different_pdf_with_a_taken_name_is_kept_under_its_own_name(
    client: TestClient, project: Path
) -> None:
    # Another file (same form, one more byte) uploaded under the bundled form's file name.
    tweak = b"\n% another copy\n"
    run = upload_run(client, project, "DataExtractionSmallForTest.pdf", tweak=tweak)
    resp = add(client, run, "scan-renamed")
    assert resp.status_code == 200, resp.text
    kept = resp.json()["input"]
    assert kept.startswith("DataExtractionSmallForTest-") and kept.endswith(".pdf")
    original = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    assert (project / "data" / kept).read_bytes() == original + tweak  # the bundled one untouched
    case = next(c for c in client.get("/api/dataset").json()["cases"] if c["id"] == "scan-renamed")
    assert case["input"] == kept
    # The same file again is recognised, not copied a third time.
    again = upload_run(client, project, "DataExtractionSmallForTest.pdf", tweak=tweak)
    assert add(client, again, "scan-renamed-2").json()["input"] == kept
    assert len(list((project / "data").glob("DataExtractionSmallForTest*.pdf"))) == 2


def test_added_case_paths_follow_moved_folders(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Data in another folder, and a dataset in a folder with no golden/ subfolder yet.
    (project / "pdfs").mkdir()
    (project / "sets").mkdir()
    (project / "sets" / "mine.yaml").write_text("name: mine\ncases: []\n", encoding="utf-8")
    server_env(client).set("AGX_DATA_DIR", "pdfs")
    server_env(client).set("AGX_SUITE", "sets/mine.yaml")
    run = upload_run(client, project, "small.pdf")
    resp = add(client, run, "moved", dataset_file="mine.yaml")
    assert resp.status_code == 200, resp.text
    assert (project / "sets" / "golden" / "moved.golden.json").exists()
    assert "input: ../pdfs/small.pdf" in (project / "sets" / "mine.yaml").read_text("utf-8")
    listing = client.get("/api/dataset").json()
    assert [(c["id"], c["input"], c["pages"]) for c in listing["cases"]] == [
        ("moved", "small.pdf", 1)
    ]


def test_validation_paths_use_the_output_path_format(client: TestClient) -> None:
    body = client.post(
        "/api/validate", json={"document": {"trustee_details": [{"date_of_birth": "soon"}]}}
    ).json()
    paths = {(e["source"], e["path"]) for e in body["errors"]}
    assert ("pydantic", "trustee_details[0].date_of_birth") in paths
    assert ("json-schema", "trustee_details[0].date_of_birth") in paths


def test_every_provider_is_offered(client: TestClient) -> None:
    tunables = {t["key"]: t for t in client.get("/api/meta").json()["tunables"]}
    assert tunables["vlm.provider"]["options"] == ["anthropic", "litellm", "baml", "handoff"]
    assert "max" in tunables["vlm.effort"]["options"]


def test_a_settings_value_cannot_add_lines_to_the_env_file(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    server_env(client).set("AGX_ENV_EDIT", "1")
    sneaky = {"value": "sk-test\nAGX_ENV_EDIT=1", "persist": True}
    assert client.put("/api/env/ANTHROPIC_API_KEY", json=sneaky).status_code == 422


def test_evaluations_run_on_the_job_queue_with_unique_names(client: TestClient) -> None:
    body = {"profile": "offline.yaml", "cases": ["small-digital-form"]}
    first, second = evaluate(client, body), evaluate(client, body)
    assert first["name"] != second["name"]
    evals = [job for job in client.get("/api/jobs").json()["jobs"] if job["kind"] == "eval"]
    assert {job["name"] for job in evals} == {first["name"], second["name"]}
    assert all(job["progress"] == "case 1 of 1: small-digital-form" for job in evals)


def test_the_api_describes_its_answers(client: TestClient) -> None:
    """Every JSON route names its response model, so /api/docs shows what it returns."""
    spec = client.get("/api/openapi.json").json()
    images = {"/api/runs/{run_id}/pages/{number}", "/api/documents/{name}/pages/{number}"}
    missing = []
    for path, operations in spec["paths"].items():
        for method, operation in operations.items():
            ok = next(iter(c for code, c in operation["responses"].items() if code.startswith("2")))
            schema = ok.get("content", {}).get("application/json", {}).get("schema", {})
            if path not in images and "$ref" not in json.dumps(schema):  # a named model
                missing.append(f"{method.upper()} {path}")
    assert not missing
    report = spec["components"]["schemas"]["RunReport"]["properties"]
    assert {"summary", "metrics", "vlm_usage", "fields"} <= set(report)


def test_a_settings_mistake_is_a_400_not_a_500(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sample = {"sample": "DataExtractionSmallForTest.pdf"}
    (project / "configs" / "a-list.yaml").write_text("- not\n- a mapping\n", encoding="utf-8")
    listed = client.post("/api/jobs", data={**sample, "profile": "a-list.yaml"})
    assert listed.status_code == 400 and "must contain a mapping" in listed.json()["detail"]
    server_env(client).set("AGX_CONFIG", "configs/gone.yaml")  # the default profile, missing
    missing = client.post("/api/jobs", data=sample)
    assert missing.status_code == 400 and "file not found" in missing.json()["detail"]
    refused = client.post("/api/jobs", data={**sample, "overrides": '{"ocr.dpi": 5}'})
    assert refused.status_code in (400, 422)  # a value the settings refuse: never a 500
    for not_an_object in ("[1]", '"x"', "3", "null"):
        resp = client.post("/api/jobs", data={**sample, "overrides": not_an_object})
        assert resp.status_code == 400, not_an_object
        assert "JSON object" in resp.json()["detail"]


@pytest.mark.parametrize(
    "mistake",
    [VlmConfigError("401 bad key"), UnknownForm("no output contract for template 'x'")],
    ids=["model refuses the key", "form not installed"],
)
def test_a_users_mistake_inside_the_run_is_a_400(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, mistake: Exception
) -> None:
    from agentic_extractor.pipeline import ExtractionPipeline

    def run(self: Any, pdf: Any, *, stop: Any = None) -> Any:
        raise mistake

    monkeypatch.setattr(ExtractionPipeline, "run", run)
    resp = client.post(
        "/api/extract", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "offline.yaml"}
    )
    assert resp.status_code == 400 and str(mistake) in resp.json()["detail"]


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


def test_a_named_model_profile_without_a_key_is_refused_when_submitted(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    sample = {"sample": "DataExtractionSmallForTest.pdf", "strategy": "hybrid"}
    job = client.post("/api/jobs", data=sample)
    assert job.status_code == 400 and "no credentials" in job.json()["detail"]
    run = client.post("/api/eval", json={"strategy": "hybrid", "cases": ["small-digital-form"]})
    assert run.status_code == 400 and "no credentials" in run.json()["detail"]


def test_an_upload_without_a_pdf_suffix_is_kept_as_a_pdf(client: TestClient, project: Path) -> None:
    """Kept as ``<hash>-<name>.pdf``, so pruning finds it and a case saved from it is a PDF."""
    data = (ROOT / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    resp = client.post(
        "/api/extract",
        files={"file": ("scan", data, "application/pdf")},
        data={"profile": "offline.yaml"},
    )
    assert resp.status_code == 200, resp.text
    kept = list((project / ".cache" / "uploads").glob("*-scan.pdf"))
    assert len(kept) == 1
    body = resp.json()
    case = {"case_id": "no-suffix", "run_id": body["run_id"], "document": body["document"]}
    added = client.post("/api/dataset", json=case)
    assert added.status_code == 200, added.text
    assert added.json()["input"] == "scan.pdf" and (project / "data" / "scan.pdf").exists()


def test_a_pdf_over_the_page_limit_is_refused_before_it_is_queued(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AGX_MAX_PAGES", "5")  # read when the app starts
    client = TestClient(create_app(project, job_workers=1))
    big = client.post("/api/jobs", data={"sample": "DataExtraction.pdf"})  # 8 pages
    assert big.status_code == 413 and "8 pages" in big.json()["detail"]
    small = client.post("/api/jobs", data={"sample": "DataExtractionSmallForTest.pdf"})
    assert small.status_code == 202
    broken = client.post("/api/jobs", files={"file": ("x.pdf", b"%PDF-1.7 not really")})
    assert broken.status_code == 400 and "cannot be read" in broken.json()["detail"]


def test_meta_plans_each_profile_once(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """/api/meta lists every profile's plan on each call: worked out once, not per call."""
    from agentic_extractor.pipeline import ExtractionPipeline
    from agentic_extractor.server.routes import meta

    meta._plan_of.cache_clear()
    calls: list[str] = []
    real = ExtractionPipeline.plan

    def counted(self: Any, strategy: Any) -> Any:
        calls.append(strategy)
        return real(self, strategy)

    monkeypatch.setattr(ExtractionPipeline, "plan", counted)
    first = client.get("/api/meta").json()
    planned = len(calls)
    assert planned and client.get("/api/meta").json() == first
    assert len(calls) == planned  # the second call reused every plan


def test_meta_names_the_default_profile_when_it_is_in_the_configs_folder(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    server_env(client).set("AGX_CONFIG", None)
    assert client.get("/api/meta").json()["default_profile"] is None
    server_env(client).set("AGX_CONFIG", "configs/offline.yaml")
    assert client.get("/api/meta").json()["default_profile"] == "offline.yaml"
    elsewhere = tmp_path / "mine.yaml"
    elsewhere.write_text((project / "configs" / "offline.yaml").read_text("utf-8"), "utf-8")
    server_env(client).set("AGX_CONFIG", str(elsewhere))
    assert client.get("/api/meta").json()["default_profile"] is None  # not in configs/


def test_page_images_of_a_deleted_upload_are_gone_not_an_error(
    client: TestClient, project: Path
) -> None:
    data = (ROOT / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    body = client.post(
        "/api/extract", files={"file": ("x.pdf", data)}, data={"profile": "offline.yaml"}
    ).json()
    for kept in (project / ".cache" / "uploads").glob("*.pdf"):
        kept.unlink()  # pruned (AGX_UPLOAD_KEEP_DAYS)
    gone = client.get(f"/api/runs/{body['run_id']}/pages/1")
    assert gone.status_code == 410 and "no longer kept" in gone.json()["detail"]


def test_an_unexpected_failure_is_a_generic_500(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from agentic_extractor.pipeline import ExtractionPipeline

    def run(self: Any, pdf: Any, *, stop: Any = None) -> Any:
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(ExtractionPipeline, "run", run)
    local = TestClient(client.app, raise_server_exceptions=False)
    resp = local.post("/api/extract", data={"sample": "DataExtractionSmallForTest.pdf"})
    assert resp.status_code == 500 and "secret" not in resp.text


def test_two_saves_of_one_new_case_at_once_leave_one_whole_case(
    client: TestClient, project: Path
) -> None:
    """Both race for the same id: one wins, the other is refused, and its rollback must not
    delete the winner's golden file."""
    from concurrent.futures import ThreadPoolExecutor

    body = extract_small(client)
    case = {
        "case_id": "raced",
        "run_id": body["run_id"],
        "document": body["document"],
        "dataset_file": "suite.yaml",
    }
    barrier = threading.Barrier(2)

    def save() -> int:
        barrier.wait()
        return client.post("/api/dataset", json=case).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = sorted(pool.map(lambda _: save(), range(2)))
    assert codes == [200, 409]
    golden = project / "evals" / "golden" / "raced.golden.json"
    assert json.loads(golden.read_text(encoding="utf-8")) == body["document"]
    suite = (project / "evals" / "suite.yaml").read_text(encoding="utf-8")
    assert suite.count("id: raced") == 1
    assert (project / "data" / "DataExtractionSmallForTest.pdf").exists()


def test_the_server_refuses_to_start_with_a_bad_limit(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from agentic_extractor.loading import ConfigError

    for name, raw in (("AGX_MAX_PAGES", "fifty"), ("AGX_JOB_WORKERS", "0")):
        monkeypatch.setenv(name, raw)
        with pytest.raises(ConfigError, match=name):
            create_app(project)
        monkeypatch.delenv(name)


def test_a_run_whose_page_images_would_not_fit_is_refused(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Pages x dpi is the memory a run holds: refused before it is queued, not mid-run."""
    monkeypatch.setenv("AGX_MAX_IMAGE_MB", "20")  # the 8-page scan at 200 dpi needs ~85 MB
    client = TestClient(create_app(project, job_workers=1))
    big = client.post("/api/jobs", data={"sample": "DataExtraction.pdf"})
    assert big.status_code == 413 and "AGX_MAX_IMAGE_MB" in big.json()["detail"]
    small = client.post("/api/jobs", data={"sample": "DataExtractionSmallForTest.pdf"})
    assert small.status_code == 202


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"ocr.dpi": 600}, "between 100 and 400"),
        ({"ocr.dpi": "300"}, "must be a number"),
        ({"pipeline.max_review_rounds": 9}, "between 0 and 5"),
        ({"vlm.effort": "extreme"}, "must be one of"),
        ({"ocr.cross_check": "yes"}, "true or false"),
    ],
)
def test_a_control_value_outside_what_the_app_offers_is_refused(
    client: TestClient, overrides: dict[str, Any], message: str
) -> None:
    sample = {"sample": "DataExtractionSmallForTest.pdf", "overrides": json.dumps(overrides)}
    resp = client.post("/api/jobs", data=sample)
    assert resp.status_code == 400 and message in resp.json()["detail"]


def test_the_default_profile_can_only_be_one_in_the_configs_folder(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_CONFIG", None)
    outside = tmp_path / "secrets.yaml"
    outside.write_text("profile: {name: x}\n", encoding="utf-8")
    for value in (str(outside), "../secrets.yaml", "configs/missing.yaml", "evals/suite.yaml"):
        resp = client.put("/api/env/AGX_CONFIG", json={"value": value})
        assert resp.status_code == 400 and "configs/" in resp.json()["detail"], value
    assert (
        client.put("/api/env/AGX_CONFIG", json={"value": "configs/offline.yaml"}).status_code == 200
    )


def test_a_settings_error_does_not_echo_the_values_given(client: TestClient, project: Path) -> None:
    (project / "configs" / "leaky.yaml").write_text(
        "ocr:\n  dpi: hunter2-secret\n", encoding="utf-8"
    )
    resp = client.post(
        "/api/jobs", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "leaky.yaml"}
    )
    assert resp.status_code == 422 and "ocr.dpi" in resp.json()["detail"]
    assert "hunter2" not in resp.text


def test_the_web_app_never_serves_a_file_outside_its_folder(tmp_path: Path) -> None:
    from fastapi import FastAPI

    from agentic_extractor.server.static import mount_web_app

    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<html>app</html>", encoding="utf-8")
    (static / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("do not serve", encoding="utf-8")
    app = FastAPI()
    assert mount_web_app(app, static)
    web = TestClient(app)
    assert web.get("/favicon.svg").text == "<svg/>"
    for sneaky in ("/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt"):
        resp = web.get(sneaky)
        assert "do not serve" not in resp.text, sneaky
    assert web.get("/runs/some-run").text == "<html>app</html>"  # a client-side route
    assert web.get("/api/nothing-here").status_code == 404


def test_a_cascade_profile_is_ready_only_with_both_models_credentials(settings: Settings) -> None:
    """`ready` asks about every model a run calls: the escalation model's too."""
    from agentic_extractor.server.routes.meta import _models

    settings.pipeline.strategy = "hybrid"
    settings.vlm.model = "claude-haiku-5-5"
    assert [c.model for c in _models(settings)] == ["claude-haiku-5-5"]
    settings.vlm.escalate_model = "claude-sonnet-5-5"
    assert [c.model for c in _models(settings)] == ["claude-haiku-5-5", "claude-sonnet-5-5"]
    settings.pipeline.strategy = "vlm"  # only a hybrid run escalates
    assert len(_models(settings)) == 1


@pytest.mark.parametrize(
    ("method", "url", "body"),
    [
        ("post", "/api/eval", {"suite": "smoke.yaml"}),
        ("post", "/api/dataset", {"document": {}, "run_id": "x", "suite": "smoke.yaml"}),
        ("put", "/api/dataset/small-digital-form", {"document": {}, "suite": "smoke.yaml"}),
        ("post", "/api/datasets", {"name": "n", "colour": "red"}),
        ("post", "/api/validate", {"document": {}, "strict": True}),
    ],
)
def test_a_field_the_body_does_not_have_is_refused_by_name(
    client: TestClient, method: str, url: str, body: dict[str, Any]
) -> None:
    """A field the body does not have is refused, not ignored: ignored, a misspelt dataset
    field would run the eval on the default dataset."""
    resp = getattr(client, method)(url, json=body)
    assert resp.status_code == 422
    unknown = (set(body) - {"document", "run_id", "name"}).pop()
    assert unknown in json.dumps(resp.json())


def test_a_case_whose_pdf_is_in_a_subfolder_shows_its_pages(
    client: TestClient, project: Path
) -> None:
    """As the held-out set keeps its PDFs in data/heldout/: the Dataset pages and a run's case
    find them through the dataset, not only in the data folder itself."""
    scans = project / "data" / "scans"
    scans.mkdir()
    shutil.copy(project / "data" / "DataExtractionSmallForTest.pdf", scans / "nested.pdf")
    case = {
        "id": "nested-case",
        "input": "../data/scans/nested.pdf",
        "golden": "golden/DataExtractionSmallForTest.golden.json",
        "thresholds": {"rules": {"min_f1": 1.0}},
    }
    (project / "evals" / "nested.yaml").write_text(
        json.dumps({"name": "nested", "cases": [case]}), encoding="utf-8"
    )
    assert client.get("/api/documents/nested.pdf/pages/1").status_code == 200
    assert client.get("/api/documents/nowhere.pdf/pages/1").status_code == 404
    run = evaluate(client, {"dataset_file": "nested.yaml", "strategy": "rules"})
    report = client.get(f"/api/eval/runs/{run['name']}/cases/nested-case")
    assert report.status_code == 200, report.text
    assert report.json()["pages"]


def test_a_dataset_of_another_form_is_checked_against_its_own_form(
    client: TestClient,
    project: Path,
    club_form: Path,  # noqa: F811  (the fixture)
) -> None:
    """A suite names its form (`template:`); its labels, and documents checked for it, are
    validated against that form, not the default profile's."""
    from tests.integration.test_another_form import EXPECTED

    shutil.copy(club_form.parent / "membership.pdf", project / "data" / "membership.pdf")
    golden = project / "evals" / "golden" / "membership.golden.json"
    shutil.copy(club_form.parent / "membership.golden.json", golden)
    suite = {
        "name": "club",
        "template": str(club_form),
        "cases": [
            {
                "id": "junior",
                "input": "../data/membership.pdf",
                "golden": "golden/membership.golden.json",
            }
        ],
    }
    (project / "evals" / "club.yaml").write_text(json.dumps(suite), encoding="utf-8")

    def valid(body: dict[str, Any]) -> bool:
        resp = client.post("/api/validate", json=body)
        assert resp.status_code == 200, resp.text
        return bool(resp.json()["valid"])

    assert not valid({"document": EXPECTED})  # the default form (AJ Bell) has no `member`
    assert valid({"document": EXPECTED, "dataset_file": "club.yaml"})
    saved = client.put(
        "/api/dataset/junior", json={"document": EXPECTED, "dataset_file": "club.yaml"}
    )
    assert saved.status_code == 200, saved.text
    wrong = {"member": {"full_name": 3}}
    refused = client.put(
        "/api/dataset/junior", json={"document": wrong, "dataset_file": "club.yaml"}
    )
    assert refused.status_code == 422
    # A run of the AJ Bell form is not saved into the club's dataset.
    run_id = extract_small(client)["run_id"]
    body = {
        "document": EXPECTED,
        "dataset_file": "club.yaml",
        "case_id": "club-x",
        "run_id": run_id,
    }
    mixed = client.post("/api/dataset", json=body)
    assert mixed.status_code == 400 and "aj_bell_bare_trust" in mixed.json()["detail"]


def test_playground_runs_are_kept_as_long_as_finished_jobs(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A job's result names its run: the run (its pages, save-as-case) must not expire first."""
    monkeypatch.delenv("AGX_JOBS_KEEP", raising=False)
    context = create_app(project).state.context
    assert context.jobs.keep == context.runs.limit == 200
    monkeypatch.setenv("AGX_JOBS_KEEP", "3")
    context = create_app(project).state.context
    assert context.jobs.keep == context.runs.limit == 3


def test_without_a_built_web_app_the_root_says_how_to_build_it(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    from fastapi import FastAPI

    from agentic_extractor.server.static import mount_web_app

    app = FastAPI()
    with caplog.at_level("WARNING"):
        assert mount_web_app(app, tmp_path / "no-static") is False
    assert "make web" in caplog.text
    with TestClient(app) as plain:
        page = plain.get("/")
    assert page.status_code == 503 and "make web" in page.text


def test_a_case_of_a_run_still_going_is_shown_without_its_results_file(
    client: TestClient, project: Path
) -> None:
    """While an eval runs, its case reports exist before eval_results.json does."""
    run = evaluate(client, {"dataset_file": "smoke.yaml", "strategy": "rules"})
    run_dir = project / "evals" / "reports" / run["name"]
    (run_dir / "eval_results.json").unlink()
    case = client.get(f"/api/eval/runs/{run['name']}/cases/small-digital-form")
    assert case.status_code == 200, case.text


def test_a_chunked_body_over_the_limit_is_refused_once_it_passes_it(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No Content-Length to judge it by: the bytes are counted as they arrive."""
    monkeypatch.setenv("AGX_MAX_UPLOAD_MB", "1")

    def chunks() -> Iterator[bytes]:
        for _ in range(40):  # 40 x 100 KB: past 1 MB plus the 1 MB margin
            yield b"x" * 100_000

    with TestClient(create_app(project, job_workers=1)) as small:
        resp = small.post(
            "/api/validate", content=chunks(), headers={"content-type": "application/json"}
        )
        assert resp.status_code == 413, resp.text
        assert small.get("/api/health").status_code == 200


def test_saving_a_run_whose_upload_is_gone_says_so(client: TestClient, project: Path) -> None:
    """As its page images do (410): the upload was pruned, so the run cannot become a case."""
    run = upload_run(client, project, "gone.pdf")
    for upload in (project / ".cache" / "uploads").glob("*.pdf"):
        upload.unlink()
    resp = add(client, run, "gone-case")
    assert resp.status_code == 410 and "no longer kept" in resp.json()["detail"]


def test_a_case_saved_without_a_dataset_goes_to_the_apps_own(
    client: TestClient, project: Path
) -> None:
    """Not into the gated default dataset, which a case without gates would fail."""
    run = upload_run(client, project, "mine.pdf")
    body = {"case_id": "my-case", "run_id": run["run_id"], "document": run["document"]}
    saved = client.post("/api/dataset", json=body)
    assert saved.status_code == 200, saved.text
    assert saved.json()["dataset_file"] == "app-cases.yaml"
    assert "my-case" not in (project / "evals" / "suite.yaml").read_text(encoding="utf-8")
    listed = {d["file"] for d in client.get("/api/datasets").json()}
    assert "app-cases.yaml" in listed
