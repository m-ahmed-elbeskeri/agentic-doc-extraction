"""The golden datasets: suite files, their cases and the labels.

GET  /api/dataset[?dataset_file=]      golden cases of one dataset, with stats
GET  /api/dataset/{case_id}[?dataset_file=]  golden JSON + labelling evidence
PUT  /api/dataset/{case_id}            update a golden label
POST /api/dataset                      add a new case from a playground run
GET  /api/documents/{name}/pages/{n}   rendered page of a dataset PDF
GET  /api/datasets                     the eval datasets (suite files), with counts
POST /api/datasets                     create one; PUT/DELETE /api/datasets/{file} edit or delete
GET  /api/datasets/cases               every case in any dataset (to build datasets from)
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

import yaml
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from agentic_extractor.core.schema import validation_report
from agentic_extractor.evaluation import Suite
from agentic_extractor.evaluation.suite_edit import (
    append_case,
    edit_suite,
    new_suite,
    validate_case_id,
)
from agentic_extractor.files import write_text_atomic
from agentic_extractor.server.context import Ctx
from agentic_extractor.server.datasets import (
    app_cases,
    case_detail,
    case_pool,
    dataset_summary,
    entries_for,
    find_case,
    keep_in_data_dir,
    keep_previous,
    move_to_trash,
    relative_to,
)
from agentic_extractor.server.models import (
    CaseAdded,
    CaseSaved,
    Dataset,
    DatasetDeleted,
    DatasetSummary,
    LabelledCase,
    PooledCase,
)
from agentic_extractor.server.pages import DATASET_DPI, page_response
from agentic_extractor.server.schemas import DatasetBody, DatasetMeta

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


# --------------------------------------------------------------------------- one dataset
@router.get("/dataset", response_model=Dataset)
def dataset(ctx: Ctx, dataset_file: str | None = None) -> dict[str, Any]:
    path = ctx.index.suite_file(dataset_file)
    s = Suite.load(path)
    return {
        "file": path.name,
        "name": s.name,
        "description": s.description,
        "critical_fields": s.critical_for(ctx.form(path.name)),
        "cases": [case_detail(case) for case in s.cases],
    }


def annotations_file(golden: Path) -> Path:
    """The labelling notes beside a golden file: ``x.golden.json`` (or ``x.json``) has
    ``x.annotations.yaml``, never the golden file itself."""
    stem = golden.name.removesuffix(".json").removesuffix(".golden")
    return golden.with_name(f"{stem}.annotations.yaml")


@router.get("/dataset/{case_id}", response_model=LabelledCase)
def dataset_case(case_id: str, ctx: Ctx, dataset_file: str | None = None) -> dict[str, Any]:
    case = find_case(ctx, dataset_file, case_id)
    return {
        "id": case.id,
        "description": case.description,
        "input": case.input.name,
        "document": json.loads(case.golden.read_text(encoding="utf-8")),
        "annotations": read_annotations(annotations_file(case.golden)),
    }


def read_annotations(path: Path) -> dict[str, Any]:
    """A case's labelling notes (a mapping); none when the file is missing, or is not YAML or
    not a mapping (logged: notes are a help for a person, never a reason to fail the page)."""
    if not path.exists():
        return {}
    try:
        notes = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, yaml.YAMLError) as exc:
        log.warning("labelling notes %s cannot be read, shown as none: %s", path.name, exc)
        return {}
    if notes is not None and not isinstance(notes, dict):
        log.warning("labelling notes %s are not a mapping, shown as none", path.name)
        return {}
    return notes or {}


@router.put("/dataset/{case_id}", response_model=CaseSaved)
def update_case(case_id: str, body: DatasetBody, ctx: Ctx) -> dict[str, Any]:
    case = find_case(ctx, body.dataset_file, case_id)
    report = validation_report(body.document, ctx.form(body.dataset_file))
    if not report["valid"]:
        raise HTTPException(422, report)
    keep_previous(case.golden)  # the label it replaces, in golden/.history/
    write_text_atomic(case.golden, json.dumps(body.document, indent=2) + "\n")
    return {"saved": case.golden.name}


@router.post("/dataset", response_model=CaseAdded)
def add_case(body: DatasetBody, ctx: Ctx) -> dict[str, Any]:
    """A playground run's document becomes a new golden case (its PDF goes to the data folder).

    Everything is checked before anything is written, and a failed write leaves no trace.
    The golden file (and a PDF copied to the data folder) is created exclusively, so of two
    saves at once only one claims each file, and a rollback removes only what this request
    created.
    """
    if not body.case_id or not body.run_id:
        raise HTTPException(400, "case_id and run_id are required")
    try:
        validate_case_id(body.case_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    run = ctx.runs.get(body.run_id)
    form = ctx.form(body.dataset_file)
    if form.template_id != run.template:
        raise HTTPException(
            400, f"the run read the form {run.template!r}; this dataset is {form.template_id!r}"
        )
    report = validation_report(body.document, form)
    if not report["valid"]:
        raise HTTPException(422, report)
    pdf = run.pdf
    # Named: that dataset. Not named: the app's own, so a new case (which has no gates until
    # someone checks its label) never makes the gated datasets fail.
    suite_path = ctx.index.suite_file(body.dataset_file) if body.dataset_file else app_cases(ctx)
    golden_rel = f"golden/{body.case_id}.golden.json"
    golden = suite_path.parent / golden_rel
    if any(c.id == body.case_id for c in Suite.load(suite_path).cases):
        raise HTTPException(409, f"case id {body.case_id!r} already exists in {suite_path.name}")
    golden.parent.mkdir(parents=True, exist_ok=True)
    try:
        golden.open("x").close()  # claimed: another save of this id now gets FileExistsError
    except FileExistsError as exc:
        raise HTTPException(409, f"{golden_rel} already exists") from exc

    try:
        target, copied = keep_in_data_dir(ctx, pdf)
    except BaseException:
        golden.unlink(missing_ok=True)
        raise
    try:
        write_text_atomic(golden, json.dumps(body.document, indent=2) + "\n")
        append_case(
            suite_path,
            body.case_id,
            body.description or "Added from the web app",
            relative_to(target, suite_path.parent),
            golden_rel,
        )
    except (OSError, ValueError) as exc:
        golden.unlink(missing_ok=True)
        if copied:
            target.unlink(missing_ok=True)
        if isinstance(exc, ValueError):
            raise HTTPException(409, str(exc)) from exc
        raise
    return {
        "case_id": body.case_id,
        "golden": golden_rel,
        "input": target.name,
        "dataset_file": suite_path.name,
    }


@router.get("/documents/{name}/pages/{number}")
def document_page(name: str, number: int, ctx: Ctx) -> Response:
    return page_response(ctx.pages, ctx.data_file(name), number, DATASET_DPI)


# --------------------------------------------------------------------------- all datasets
@router.get("/datasets", response_model=list[DatasetSummary])
def dataset_list(ctx: Ctx) -> list[dict[str, Any]]:
    return [dataset_summary(ctx, name, path, s) for name, (path, s) in ctx.index.datasets().items()]


@router.get("/datasets/cases", response_model=list[PooledCase])
def dataset_cases(ctx: Ctx) -> list[dict[str, Any]]:
    return [{k: v for k, v in c.items() if k != "entry"} for c in case_pool(ctx).values()]


@router.post("/datasets", status_code=201, response_model=DatasetSummary)
def dataset_create(body: DatasetMeta, ctx: Ctx) -> dict[str, Any]:
    if not body.name.strip():
        raise HTTPException(400, "a dataset needs a name")
    stem = (body.file or body.name).strip().lower().removesuffix(".yaml")
    stem = re.sub(r"[^a-z0-9]+", "-", stem).strip("-")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,47}", stem):
        raise HTTPException(400, "file name must be letters, digits and '-'")
    path = ctx.suite_path().parent / f"{stem}.yaml"
    if path.exists():
        raise HTTPException(409, f"{path.name} already exists")
    critical = body.critical_fields  # None: the form's own, as the bundled datasets do
    try:
        new_suite(
            path,
            body.name.strip(),
            body.description.strip(),
            critical,
            entries_for(ctx, body.cases),
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return dataset_summary(ctx, path.name, path, Suite.load(path))


@router.put("/datasets/{file}", response_model=DatasetSummary)
def dataset_edit(file: str, body: DatasetMeta, ctx: Ctx) -> dict[str, Any]:
    path = ctx.index.suite_file(file)
    if not body.name.strip():
        raise HTTPException(400, "a dataset needs a name")
    current = [c.id for c in Suite.load(path).cases]
    try:
        edit_suite(
            path,
            name=body.name.strip(),
            description=body.description.strip(),
            critical_fields=body.critical_fields,
            remove=[i for i in current if i not in body.cases],
            add=entries_for(ctx, [i for i in body.cases if i not in current]),
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return dataset_summary(ctx, path.name, path, Suite.load(path))


@router.delete("/datasets/{file}", response_model=DatasetDeleted)
def dataset_delete(file: str, ctx: Ctx) -> dict[str, Any]:
    """Take the dataset out of the list: its suite file moves to the ``.deleted`` folder beside
    it (a bundled dataset, too, can be put back from there), and its PDFs and golden files stay
    (others may use them)."""
    path = ctx.index.suite_file(file)
    if path == ctx.suite_path():
        raise HTTPException(400, "the default dataset cannot be deleted")
    move_to_trash(path)
    return {"deleted": path.name}
