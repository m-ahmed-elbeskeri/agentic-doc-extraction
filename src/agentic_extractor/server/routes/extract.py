"""Running the pipeline from the Playground.

POST /api/extract                run the pipeline on an upload or a bundled sample
POST /api/jobs                   queue an extraction; returns 202 and a job id
GET  /api/jobs[/{id}]            job status (queued with position, running, done, failed,
                                 cancelled) and, once done, its result (an extraction or an eval)
DELETE /api/jobs/{id}            cancel a job: a queued one never runs, a running one stops
                                 before its next agent (no further model calls)
GET  /api/runs/{id}/pages/{n}    rendered page image of a run (PNG)
POST /api/validate               JSON-Schema + Pydantic validation of a document
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import threading
import time
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from agentic_extractor.config import Settings
from agentic_extractor.core.schema import validation_report
from agentic_extractor.core.state import RunStopped
from agentic_extractor.evaluation import compare_documents, field_kinds
from agentic_extractor.files import write_bytes_atomic
from agentic_extractor.mistakes import USER_MISTAKES
from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult
from agentic_extractor.reading.pdf import PdfDocument
from agentic_extractor.server.context import AppContext, Ctx, user_mistake
from agentic_extractor.server.jobs import Job
from agentic_extractor.server.limits import Limits, image_mb
from agentic_extractor.server.models import (
    Extraction,
    JobAccepted,
    JobList,
    JobStatus,
    JobSummary,
    ValidationReport,
)
from agentic_extractor.server.pages import VIEWER_DPI, page_response
from agentic_extractor.server.queued import run_queued, submit
from agentic_extractor.server.schemas import ValidateBody
from agentic_extractor.vlm import VlmConfigError

router = APIRouter(prefix="/api")
log = logging.getLogger(__name__)

# The form fields /api/extract and /api/jobs both take.
Upload = Annotated[UploadFile | None, File()]
FormText = Annotated[str | None, Form()]


@router.post("/extract", response_model=Extraction)
async def extract(
    request: Request,
    ctx: Ctx,
    file: Upload = None,
    sample: FormText = None,
    profile: FormText = None,
    strategy: FormText = None,
    model: FormText = None,
    overrides: FormText = None,  # JSON object of tunables
) -> Any:  # the result, or a 429 when the queue is full
    """Synchronous: fine for digital PDFs and scripts. Scanned PDFs take about 90 s, so
    clients behind a proxy with a shorter timeout should use /api/jobs. It runs on the job
    queue too, and waits for it without holding a request thread (see `server/queued.py`)."""
    pdf, name, settings = await run_in_threadpool(
        take_input, ctx, file, sample, profile, strategy, model, overrides
    )
    return await run_queued(
        ctx.jobs,
        lambda control: run_extraction(ctx, pdf, name, settings, profile, control.stop),
        {"filename": name, "profile": profile, "kind": "extract"},
        disconnected=request.is_disconnected,  # a client that leaves stops the job
    )


@router.post("/jobs", status_code=202, response_model=JobAccepted)
def submit_job(
    request: Request,
    ctx: Ctx,
    file: Upload = None,
    sample: FormText = None,
    profile: FormText = None,
    strategy: FormText = None,
    model: FormText = None,
    overrides: FormText = None,
) -> Any:
    """Queue an extraction and return at once; poll the status URL for the result."""
    pdf, name, settings = take_input(ctx, file, sample, profile, strategy, model, overrides)
    job = submit(
        ctx.jobs,
        lambda control: run_extraction(ctx, pdf, name, settings, profile, control.stop),
        {"filename": name, "profile": profile, "kind": "extract"},
    )
    return accepted(request, ctx, job)


def accepted(request: Request, ctx: AppContext, job: Job | JSONResponse) -> Any:
    """The 202 answer for a queued job (its summary and where to poll), or the 429 as it is."""
    if isinstance(job, JSONResponse):
        return job
    return {
        **job.summary(ctx.jobs.position(job)),
        "status_url": str(request.url_for("job_status", job_id=job.id)),
    }


@router.get("/jobs/{job_id}", name="job_status", response_model=JobStatus)
def job_status(job_id: str, ctx: Ctx) -> dict[str, Any]:
    job = _job(ctx, job_id)
    out = job.summary(ctx.jobs.position(job))
    if job.status == "done":
        out["result"] = job.result
    return out


@router.delete("/jobs/{job_id}", status_code=202, response_model=JobSummary)
def cancel_job(job_id: str, ctx: Ctx) -> dict[str, Any]:
    """Cancel a job; 409 if it has already finished. Poll its status to see it stop."""
    job = _job(ctx, job_id)
    if not ctx.jobs.cancel(job):
        raise HTTPException(409, f"job {job_id!r} has already finished ({job.status})")
    return job.summary(ctx.jobs.position(job))


def _job(ctx: AppContext, job_id: str) -> Job:
    job = ctx.jobs.get(job_id)
    if job is None:
        raise HTTPException(404, f"unknown or expired job {job_id!r}")
    return job


@router.get("/jobs", response_model=JobList)
def job_list(ctx: Ctx) -> dict[str, Any]:
    jobs = ctx.jobs
    return {"stats": jobs.stats(), "jobs": [j.summary(jobs.position(j)) for j in jobs.recent()]}


@router.get("/runs/{run_id}/pages/{number}")
def run_page(run_id: str, number: int, ctx: Ctx) -> Response:
    run = ctx.runs.get(run_id)
    if not 1 <= number <= run.pages:
        raise HTTPException(404, "no such page")
    return page_response(ctx.pages, run.pdf, number, VIEWER_DPI)


@router.post("/validate", response_model=ValidationReport)
def validate(body: ValidateBody, ctx: Ctx) -> dict[str, Any]:
    return validation_report(body.document, ctx.form(body.dataset_file))


# --------------------------------------------------------------------------- helpers
_SAFE_STEM = re.compile(r"[^\w.\-]+")


def take_input(
    ctx: AppContext,
    file: UploadFile | None,
    sample: str | None,
    profile: str | None,
    strategy: str | None,
    model: str | None,
    overrides: str | None,
) -> tuple[Path, str, Settings]:
    """Check and save the request's PDF and settings, before any work is queued."""
    if file is not None and file.filename:
        data = _read_upload(file, ctx.limits)
        if not data.startswith(b"%PDF"):
            raise HTTPException(400, "the upload is not a PDF")
        sizes = _check_pages(data, ctx.limits)
        ctx.uploads_dir.mkdir(parents=True, exist_ok=True)
        _prune_uploads(ctx.uploads_dir, ctx.limits)
        name = Path(file.filename).name
        # Always ``.pdf``: pruning finds it, and a case saved from it is served as a PDF. The
        # client's name is kept only as letters, digits, '-', '_' and '.' (a ':' or '?' is not
        # a file name on Windows).
        stem = _SAFE_STEM.sub("_", Path(name).stem)[:80] or "upload"
        pdf = ctx.uploads_dir / f"{hashlib.sha256(data).hexdigest()[:12]}-{stem}.pdf"
        if pdf.exists():
            os.utime(pdf)  # the same file again: refresh its age, never rewrite it under a job
        else:
            write_bytes_atomic(pdf, data)
    elif sample:
        pdf, name = ctx.data_file(sample), sample
        sizes = _check_pages(pdf, ctx.limits)
    else:
        raise HTTPException(400, "send a PDF `file` or a `sample` name")
    try:
        tunables = json.loads(overrides) if overrides else {}
    except json.JSONDecodeError as exc:
        raise HTTPException(400, "overrides must be a JSON object") from exc
    if not isinstance(tunables, dict):
        raise HTTPException(400, "overrides must be a JSON object")
    settings = ctx.settings_for(profile, strategy, model, tunables)
    if (needed := image_mb(sizes, settings.ocr.dpi)) > ctx.limits.max_image_mb:
        raise HTTPException(
            413,
            f"its pages at {settings.ocr.dpi} dpi need about {needed:.0f} MB of images; this "
            f"server allows {ctx.limits.max_image_mb} MB a run (AGX_MAX_IMAGE_MB)",
        )
    try:  # a profile naming a model it has no key for: refused now, not after the queue
        ExtractionPipeline(settings).require_credentials()
    except VlmConfigError as exc:
        raise user_mistake(exc) from exc
    return pdf, name, settings


def _check_pages(source: Path | bytes, limits: Limits) -> list[tuple[float, float]]:
    """The PDF's page sizes; 413 past ``AGX_MAX_PAGES`` pages, 400 if it cannot be read."""
    try:
        with PdfDocument(source) as doc:
            sizes = [doc.page_size(n) for n in range(1, doc.page_count + 1)]
    except Exception as exc:  # PyMuPDF's own errors: a damaged or encrypted file
        raise HTTPException(400, f"the PDF cannot be read: {exc}") from exc
    if len(sizes) > limits.max_pages:
        raise HTTPException(
            413,
            f"the PDF has {len(sizes)} pages; this server takes at most {limits.max_pages} "
            "(AGX_MAX_PAGES)",
        )
    return sizes


def _read_upload(file: UploadFile, limits: Limits) -> bytes:
    """The upload; 413 past ``AGX_MAX_UPLOAD_MB`` (a body without a Content-Length is only
    caught here, after it was received; one with is refused before, by ``limits.BodyLimit``)."""
    data = file.file.read(limits.max_upload_bytes + 1)
    if len(data) > limits.max_upload_bytes:
        raise HTTPException(
            413, f"the upload is over {limits.max_upload_mb} MB (AGX_MAX_UPLOAD_MB)"
        )
    return data


def _prune_uploads(folder: Path, limits: Limits) -> None:
    """Delete uploads older than ``AGX_UPLOAD_KEEP_DAYS``, so the folder stays small. A run
    whose upload is gone can no longer show its pages (410)."""
    cutoff = time.time() - limits.upload_keep_days * 86400
    for old in folder.glob("*.pdf"):
        try:
            if old.stat().st_mtime < cutoff:
                old.unlink()
        except OSError:  # in use or already gone: try again next time
            continue


def run_extraction(
    ctx: AppContext,
    pdf: Path,
    name: str,
    settings: Settings,
    profile: str | None,
    stop: threading.Event | None = None,
) -> dict[str, Any]:
    """The pipeline, plus what the web app shows: score against ground truth, page sizes."""
    try:
        result = ExtractionPipeline(settings).run(pdf, stop=stop)
    except RunStopped:
        raise
    except USER_MISTAKES as exc:  # a model that refuses the key, a form not installed, ...
        raise user_mistake(exc) from exc
    except Exception as exc:  # a bug: the traceback goes to the log, not to the client
        log.exception("extraction of %s failed", name)
        raise HTTPException(500, "the extraction failed (see the server log)") from exc
    return {
        "run_id": ctx.runs.add(result, pdf),
        "filename": name,
        "document": result.document,
        "report": result.report(),
        "validation": validation_report(result.document, result.state.form),
        "pages": _pages(result),
        "golden": _score(ctx, pdf, result),
        "config": {
            "file": profile,
            "name": settings.profile.name,
            "strategy": result.state.strategy,
            "provider": settings.vlm.provider,
            "model": settings.vlm.model,
        },
    }


def _pages(result: ExtractionResult) -> list[dict[str, Any]]:
    return [
        {
            "number": p.number,
            "width": p.width_px,
            "height": p.height_px,
            "text_layer": p.has_text_layer,
            "sections": [s for s, _, _ in p.section_spans],
        }
        for p in result.state.pages
    ]


def _score(ctx: AppContext, pdf: Path, result: ExtractionResult) -> dict[str, Any] | None:
    """The run scored against the PDF's golden label, if a dataset has one."""
    golden = ctx.golden_for(pdf)
    if not golden:
        return None
    cmp = compare_documents(
        golden["document"],
        result.document,
        golden["critical_fields"],
        kinds=field_kinds(result.state.template),
    )
    return {
        "case_id": golden["case_id"],
        "metrics": cmp.metrics(),
        "fields": [f.to_dict() for f in cmp.fields],
    }
