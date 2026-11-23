"""Running the eval suite and browsing past runs.

POST /api/eval                         queue an eval of the suite (or another dataset:
                                       {"dataset_file": file}); 202 and a job id, polled at
                                       GET /api/jobs/{id} like an extraction (with progress)
GET  /api/eval/runs[/{name}]           past eval runs
GET  /api/eval/runs/{name}/cases/{id}  a run's extraction report for one case (boxes, checks)
                                       (?repeat=k: of its repeat k; else the one it shows)
"""

from __future__ import annotations

import json
import logging
import shutil
import uuid
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request

from agentic_extractor.config import MAX_EVAL_REPEATS, OcrConfig, Settings
from agentic_extractor.errors import ConfigError
from agentic_extractor.evaluation import Suite, run_suite, write_reports
from agentic_extractor.evaluation.history import find_run, list_runs, prune_runs
from agentic_extractor.evaluation.results import EvalResults, SavedCase, load_results, served
from agentic_extractor.pipeline import require_credentials
from agentic_extractor.reading.pdf import PdfDocument, usable_text_layer
from agentic_extractor.server.context import Ctx
from agentic_extractor.server.jobs import JobControl
from agentic_extractor.server.models import CaseReport, EvalRun, EvalRunSummary, JobAccepted
from agentic_extractor.server.queued import accepted, submit
from agentic_extractor.server.schemas import EvalBody

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/eval")


@router.post("", status_code=202, response_model=JobAccepted)
def evaluate(body: EvalBody, request: Request, ctx: Ctx) -> Any:
    """Queue an eval of a pipeline on a dataset: 202 with the job, or 429 when the queue is
    full. Like an extraction it counts against the limit on concurrent work, reports which case
    it is on, and can be cancelled (DELETE /api/jobs/{id})."""
    settings = ctx.settings_for(body.profile, body.strategy, body.model, body.overrides)
    require_credentials(settings)  # a model with no key: refused now, not case by case
    dataset_file = ctx.index.suite_file(body.dataset_file)
    suite = Suite.load(dataset_file)
    if unknown := sorted(set(body.cases) - {c.id for c in suite.cases}):
        raise HTTPException(400, f"unknown case(s) {', '.join(unknown)} in {dataset_file.name}")
    suite.check_files(body.cases or None)  # a missing PDF or label: refused before the queue
    # Unique even for two runs started in the same second.
    stamp = f"{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:4]}"
    name = f"app-{stamp}-{Path(body.profile or 'default').stem}"
    # Read once, now: a folder changed in the Settings page mid-run must not split the run.
    run_dir = ctx.reports_dir() / name
    keep = ctx.limits.reports_keep
    job = submit(
        ctx.jobs,
        lambda control: _run_eval(body, settings, suite, dataset_file, run_dir, control, keep),
        {"filename": dataset_file.name, "profile": body.profile, "kind": "eval", "name": name},
    )
    return accepted(request, ctx.jobs, job)


def _run_eval(
    body: EvalBody,
    settings: Settings,
    suite: Suite,
    dataset_file: Path,
    run_dir: Path,
    control: JobControl,
    keep: int,
) -> dict[str, Any]:
    """The eval, written to ``run_dir`` (its folder name is the run's name); then the oldest
    runs past the newest ``keep`` are deleted (``AGX_REPORTS_KEEP``). A run that is cancelled
    or fails leaves no folder behind: its case reports are removed with it."""
    try:
        result = run_suite(
            suite,
            settings,
            case_ids=body.cases or None,
            # Per-case extraction reports (boxes, checks, unread areas) for the Runs page.
            outputs_dir=run_dir / "outputs",
            stop=control.stop,
            progress=control.progress,
            repeats=body.repeats,
        )
        result.config.update(
            {
                "file": body.profile,
                "overrides": {k: v for k, v in body.overrides.items() if v not in (None, "")},
                "label": body.label,
                "dataset_file": dataset_file.name,
            }
        )
        write_reports(result, run_dir)
    except BaseException:
        shutil.rmtree(run_dir, ignore_errors=True)
        raise
    prune_runs(run_dir.parent, keep)
    return {"name": run_dir.name, **result.to_dict()}


@router.get("/runs", response_model=list[EvalRunSummary])
def eval_runs(ctx: Ctx) -> list[dict[str, Any]]:
    return list_runs(ctx.reports_dir(), ctx.baselines_dir())


@router.get("/runs/{name}", response_model=EvalRun)
def eval_run(name: str, ctx: Ctx) -> dict[str, Any]:
    path = find_run(ctx.reports_dir(), ctx.baselines_dir(), name)
    if path is None:
        raise HTTPException(404, f"unknown run {name!r}")
    results = _results(path)
    if results is None:
        raise HTTPException(404, f"the results of run {name!r} cannot be read")
    return {"name": name, **served(results)}


def _results(path: Path) -> EvalResults | None:
    """A run's ``eval_results.json``; None (logged) when it cannot be read or is not a run's,
    as the runs listing skips it."""
    try:
        return load_results(path)
    except ConfigError as exc:
        log.warning("eval results %s cannot be read: %s", path, exc)
        return None


def _case_report_file(
    run_dir: Path, case_id: str, case: SavedCase | None, repeat: int | None
) -> Path | None:
    """Where a case's report is: the file ``per_repeat`` names for the repeat asked for, else
    for the repeat shown (repeats that read the same share one file). A run still going has no
    results yet: then ``<case>.report.json``, else ``<case>.r<k>.report.json``."""
    outputs = run_dir / "outputs"
    if case is not None:
        record = case.per_repeat[(repeat or case.shown_repeat) - 1]
        named = record.outputs.get("report")
        path = (run_dir / named).resolve() if named else None
        return path if path is not None and path.parent == outputs.resolve() else None
    plain = outputs / f"{case_id}.report.json"
    if repeat is None and plain.exists():
        return plain
    numbered = outputs / f"{case_id}.r{repeat or 1}.report.json"
    return numbered if numbered.exists() else plain


@router.get("/runs/{name}/cases/{case_id}", response_model=CaseReport)
def eval_run_case(
    name: str,
    case_id: str,
    ctx: Ctx,
    repeat: Annotated[int | None, Query(ge=1, le=MAX_EVAL_REPEATS)] = None,
) -> dict[str, Any]:
    """The extraction report a run kept for one case, with the page sizes to draw it on: of
    repeat ``repeat`` (1-based, as ``shown_repeat`` and ``per_repeat`` number them), else of
    the repeat the case shows (its worst). 404 for a repeat the case did not run."""
    reports = ctx.reports_dir().resolve()
    run_dir = (reports / name).resolve()
    path = (run_dir / "outputs" / f"{case_id}.report.json").resolve()
    if reports not in run_dir.parents or path.parent != run_dir / "outputs":
        raise HTTPException(404, f"unknown case {case_id!r}")
    results_file = run_dir / "eval_results.json"
    results = _results(results_file) if results_file.exists() else None
    if results is None and results_file.exists():
        raise HTTPException(404, f"the results of run {name!r} cannot be read")
    cases = results.cases if results is not None else []
    case = next((c for c in cases if c.id == case_id), None)
    if repeat is not None and (case is None or repeat > case.repeats):
        raise HTTPException(404, f"case {case_id!r} has no repeat {repeat} in this run")
    report_file = _case_report_file(run_dir, case_id, case, repeat)
    if report_file is None or not report_file.exists():
        # A code as well as words: the web app tells this 404 from an unknown case by the code.
        raise HTTPException(
            404,
            {"code": "case_reports_not_kept", "message": "this run did not keep per-case reports"},
        )
    try:
        report = json.loads(report_file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise HTTPException(404, f"the report of case {case_id!r} cannot be read") from exc
    if not isinstance(report, dict):
        raise HTTPException(404, f"the report of case {case_id!r} is not a case report")
    # The case's PDF through the run's own dataset (where the case says it is), else by name.
    # A run still going has case reports but no results file yet.
    dataset_file = results.config.get("dataset_file") if results is not None else None
    source = report.get("source")
    pdf = ctx.index.case_pdf(dataset_file, case_id) if dataset_file else None
    if pdf is None:
        if not isinstance(source, str):  # an old or partial report names no document
            raise HTTPException(404, f"the report of case {case_id!r} names no document")
        pdf = ctx.data_file(source)
    # The run's own rule for a digital page (its ocr settings), as the OCR agent applied it.
    saved = (report.get("config") or {}).get("ocr") or {}  # its keys may differ: read two
    ocr = OcrConfig.model_validate(
        {k: saved[k] for k in ("use_text_layer", "min_text_layer_chars") if k in saved}
    )
    pages: list[dict[str, Any]] = []
    with PdfDocument(pdf) as doc:
        for n in range(1, doc.page_count + 1):
            width, height = doc.page_size(n)
            pages.append(
                {
                    "number": n,
                    "width": width,
                    "height": height,
                    "text_layer": bool(usable_text_layer(doc, n, ocr)),
                    "sections": [],
                }
            )
    return {"input": pdf.name, "report": report, "pages": pages}
