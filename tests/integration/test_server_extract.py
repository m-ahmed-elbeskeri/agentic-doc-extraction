"""The extraction routes: a sample or an upload through a profile, as a job or at once,
its pages, and what a request may ask for."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import json
import os
import threading
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from agentic_extractor.errors import UnknownForm, VlmConfigError
from agentic_extractor.server import create_app
from tests.integration.server_support import (
    extract_small,
    finished,
    server_env,
)

ROOT = Path(__file__).resolve().parents[2]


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


def test_validation_paths_use_the_output_path_format(client: TestClient) -> None:
    body = client.post(
        "/api/validate", json={"document": {"trustee_details": [{"date_of_birth": "soon"}]}}
    ).json()
    paths = {(e["source"], e["path"]) for e in body["errors"]}
    assert ("pydantic", "trustee_details[0].date_of_birth") in paths
    assert ("json-schema", "trustee_details[0].date_of_birth") in paths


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


def test_an_unreadable_pdf_gets_a_fixed_message_not_the_librarys(client: TestClient) -> None:
    """Damaged or encrypted: the same words either way, nothing of PyMuPDF's own message."""
    import pymupdf

    from agentic_extractor.server.routes.extract import UNREADABLE_PDF

    new_pdf: Any = pymupdf.open  # PyMuPDF is untyped
    doc = new_pdf()
    doc.new_page()
    encrypted = doc.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="u", owner_pw="o")
    for body in (b"%PDF-1.7 not really", encrypted):
        resp = client.post("/api/extract", files={"file": ("x.pdf", body)})
        assert resp.status_code == 400 and resp.json()["detail"] == UNREADABLE_PDF


def test_a_refused_upload_leaves_no_file_behind(client: TestClient, project: Path) -> None:
    """Every check comes first (the settings, a model's credentials, the image budget); the
    upload is written only when its job runs."""
    pdf = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    uploads = project / ".cache" / "uploads"
    for data in (
        {"profile": "no-such-profile.yaml"},
        {"profile": "offline.yaml", "overrides": "[1]"},
        {"profile": "offline.yaml", "overrides": '{"ocr.dpi": 9999}'},
    ):
        resp = client.post("/api/jobs", files={"file": ("mine.pdf", pdf)}, data=data)
        assert resp.status_code == 400, (data, resp.text)
        assert not uploads.exists() or not list(uploads.iterdir()), data
    ok = client.post(
        "/api/extract", files={"file": ("mine.pdf", pdf)}, data={"profile": "offline.yaml"}
    )
    assert ok.status_code == 200 and len(list(uploads.iterdir())) == 1


def test_a_queued_upload_waits_on_disk_and_goes_if_its_job_never_runs(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """While queued, an upload is a staged file (the queue holds its path, not the bytes);
    cancelled before it runs, or refused by a full queue, it is deleted; run, it becomes the
    upload."""
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(project / ".cache" / "ocr"))
    monkeypatch.setenv("AGX_JOB_QUEUE", "1")
    app = create_app(project, job_workers=1)
    gate = threading.Event()
    app.state.context.jobs.submit(lambda _: (gate.wait(10), {})[1], {})
    uploads = project / ".cache" / "uploads"
    pdf = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    form = {"profile": "offline.yaml"}
    with TestClient(app) as client:
        queued = client.post("/api/jobs", files={"file": ("mine.pdf", pdf)}, data=form).json()
        staged = list(uploads.glob(".*.part"))
        assert len(staged) == 1 and not list(uploads.glob("*.pdf"))
        full = client.post("/api/jobs", files={"file": ("two.pdf", pdf + b"%2")}, data=form)
        assert full.status_code == 429 and len(list(uploads.glob(".*.part"))) == 1
        assert client.delete(f"/api/jobs/{queued['id']}").status_code == 202
        assert not list(uploads.glob(".*.part"))  # cancelled before it ran: gone
        gate.set()
        ran = client.post("/api/jobs", files={"file": ("mine.pdf", pdf)}, data=form).json()
        assert finished(client, ran)["status"] == "done"
        assert not list(uploads.glob(".*.part")) and len(list(uploads.glob("*-mine.pdf"))) == 1


def test_the_servers_own_errors_keep_their_status_codes(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Raised outside the routes as domain errors (errors.py), answered once by the app: an
    unknown run is a 404, an unknown profile a 400, a full page renderer a 503 to retry."""
    from agentic_extractor.errors import Busy

    assert client.get("/api/runs/nope/pages/1").status_code == 404
    unknown = client.post("/api/extract", data={"sample": "x.pdf", "profile": "nope.yaml"})
    assert unknown.status_code in (400, 404) and "unknown" in unknown.json()["detail"]
    run = client.post(
        "/api/extract", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "offline.yaml"}
    ).json()

    def busy(*_: Any) -> bytes:
        raise Busy("busy rendering pages: retry shortly", retry_after_s=5)

    monkeypatch.setattr(client.app.state.context.pages, "page", busy)  # type: ignore[attr-defined]
    resp = client.get(f"/api/runs/{run['run_id']}/pages/1")
    assert resp.status_code == 503 and resp.headers["retry-after"] == "5"
    assert resp.json()["detail"] == "busy rendering pages: retry shortly"


def test_a_finished_extraction_is_kept_when_its_golden_file_cannot_be_read(
    client: TestClient, project: Path
) -> None:
    golden = project / "evals" / "golden" / "DataExtractionSmallForTest.golden.json"
    golden.write_text("{written halfway", encoding="utf-8")
    body = extract_small(client)
    assert body["golden"] is None and body["document"]  # not scored, not lost
