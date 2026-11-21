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

import hashlib
import json
import os
import re
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

from agentic_extractor.core.paths import flatten
from agentic_extractor.core.schema import validation_report
from agentic_extractor.evaluation import Case, Suite
from agentic_extractor.evaluation.suite import (
    append_case,
    edit_suite,
    new_suite,
    raw_cases,
    validate_case_id,
)
from agentic_extractor.files import write_text_atomic
from agentic_extractor.reading.pdf import page_count
from agentic_extractor.server.context import AppContext, Ctx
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

router = APIRouter(prefix="/api")


# --------------------------------------------------------------------------- one dataset
# The query parameter's old name, refused rather than ignored: ignored, a client still sending
# it would be shown the default dataset as if it were the one it asked for.
_OLD_QUERY = Query(None, include_in_schema=False)


def _no_old_query(suite: str | None) -> None:
    if suite is not None:
        raise HTTPException(422, "the query parameter `suite` is now `dataset_file`")


@router.get("/dataset", response_model=Dataset)
def dataset(
    ctx: Ctx, dataset_file: str | None = None, suite: str | None = _OLD_QUERY
) -> dict[str, Any]:
    _no_old_query(suite)
    path = ctx.suite_file(dataset_file)
    s = Suite.load(path)
    return {
        "file": path.name,
        "name": s.name,
        "description": s.description,
        "critical_fields": s.critical_fields,
        "cases": [_case_detail(case) for case in s.cases],
    }


@router.get("/dataset/{case_id}", response_model=LabelledCase)
def dataset_case(
    case_id: str, ctx: Ctx, dataset_file: str | None = None, suite: str | None = _OLD_QUERY
) -> dict[str, Any]:
    _no_old_query(suite)
    case = _find_case(ctx, dataset_file, case_id)
    notes_file = case.golden.with_name(
        case.golden.name.replace(".golden.json", ".annotations.yaml")
    )
    annotations = (
        yaml.safe_load(notes_file.read_text(encoding="utf-8")) if notes_file.exists() else {}
    )
    return {
        "id": case.id,
        "description": case.description,
        "input": case.input.name,
        "document": json.loads(case.golden.read_text(encoding="utf-8")),
        "annotations": annotations or {},
    }


@router.put("/dataset/{case_id}", response_model=CaseSaved)
def update_case(case_id: str, body: DatasetBody, ctx: Ctx) -> dict[str, Any]:
    case = _find_case(ctx, body.dataset_file, case_id)
    report = validation_report(body.document, ctx.form())
    if not report["valid"]:
        raise HTTPException(422, report)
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
    report = validation_report(body.document, ctx.form())
    if not report["valid"]:
        raise HTTPException(422, report)
    _, pdf = ctx.runs.get(body.run_id)
    suite_path = ctx.suite_file(body.dataset_file)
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
        target, copied = _keep_in_data_dir(ctx, pdf)
    except BaseException:
        golden.unlink(missing_ok=True)
        raise
    try:
        write_text_atomic(golden, json.dumps(body.document, indent=2) + "\n")
        append_case(
            suite_path,
            body.case_id,
            body.description or "Added from the web app",
            _relative_to(target, suite_path.parent),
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
    return page_response(ctx.data_file(name), number, DATASET_DPI)


# --------------------------------------------------------------------------- all datasets
@router.get("/datasets", response_model=list[DatasetSummary])
def dataset_list(ctx: Ctx) -> list[dict[str, Any]]:
    return [dataset_summary(ctx, name, path, s) for name, (path, s) in ctx.datasets().items()]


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
    critical = body.critical_fields
    if critical is None:
        critical = Suite.load(ctx.suite_path()).critical_fields
    try:
        new_suite(
            path,
            body.name.strip(),
            body.description.strip(),
            critical,
            _entries_for(ctx, body.cases),
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return dataset_summary(ctx, path.name, path, Suite.load(path))


@router.put("/datasets/{file}", response_model=DatasetSummary)
def dataset_edit(file: str, body: DatasetMeta, ctx: Ctx) -> dict[str, Any]:
    path = ctx.suite_file(file)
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
            add=_entries_for(ctx, [i for i in body.cases if i not in current]),
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return dataset_summary(ctx, path.name, path, Suite.load(path))


@router.delete("/datasets/{file}", response_model=DatasetDeleted)
def dataset_delete(file: str, ctx: Ctx) -> dict[str, Any]:
    """Delete the suite file only; its PDFs and golden files stay (others may use them)."""
    path = ctx.suite_file(file)
    if path == ctx.suite_path():
        raise HTTPException(400, "the default dataset cannot be deleted")
    path.unlink()
    return {"deleted": path.name}


# --------------------------------------------------------------------------- helpers
def dataset_summary(ctx: AppContext, name: str, path: Path, s: Suite) -> dict[str, Any]:
    per_case = [case_stats(c) for c in s.cases]
    return {
        "file": name,
        "name": s.name,
        "description": s.description,
        "cases": len(s.cases),
        "pages": sum(p for p, _ in per_case),
        "fields": sum(f for _, f in per_case),
        "critical_fields": len(s.critical_fields),
        "default": path == ctx.suite_path(),
        "modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds"),
    }


def case_pool(ctx: AppContext) -> dict[str, dict[str, Any]]:
    """Every case in any dataset, by id; the first dataset (the default) wins a clash."""
    pool: dict[str, dict[str, Any]] = {}
    for name, (path, s) in ctx.datasets().items():
        raw = {str(c.get("id")): c for c in raw_cases(path)}
        for case in s.cases:
            if case.id in pool:
                pool[case.id]["datasets"].append(name)
                continue
            pages, fields = case_stats(case)
            pool[case.id] = {
                "id": case.id,
                "description": case.description,
                "input": case.input.name,
                "tags": case.tags,
                "pages": pages,
                "fields": fields,
                "datasets": [name],
                "entry": raw[case.id],  # as written, paths relative to the suite folder
            }
    return pool


def case_stats(case: Case) -> tuple[int, int]:
    """(pages, labelled fields) of a case."""
    return _pages(str(case.input), _mtime(case.input)), _golden(case)[0]


def _golden(case: Case) -> tuple[int, tuple[str, ...]]:
    """(labelled fields, sections with an answer) of a case's golden file."""
    return _golden_stats(str(case.golden), _mtime(case.golden))


# Both cached until the file changes (its mtime is part of the key); 0 is a missing file.
@lru_cache(maxsize=256)
def _golden_stats(golden: str, mtime: float) -> tuple[int, tuple[str, ...]]:
    if not mtime:
        return 0, ()
    doc = json.loads(Path(golden).read_text(encoding="utf-8"))
    fields = sum(1 for _, v in flatten(doc) if v is not None)
    return fields, tuple(k for k, v in doc.items() if v)


@lru_cache(maxsize=256)
def _pages(pdf: str, mtime: float) -> int:
    return page_count(pdf) if mtime else 0


def _mtime(path: Path) -> float:
    return path.stat().st_mtime if path.exists() else 0.0


def _case_detail(case: Case) -> dict[str, Any]:
    pages, fields = case_stats(case)
    return {
        "id": case.id,
        "description": case.description,
        "tags": case.tags,
        "input": case.input.name,
        "golden": case.golden.name,
        "pages": pages,
        "fields": fields,
        "sections": list(_golden(case)[1]),
        "thresholds": {k: v.model_dump() for k, v in case.thresholds.items()},
    }


def _find_case(ctx: AppContext, dataset_file: str | None, case_id: str) -> Case:
    case = next((c for c in ctx.load_suite(dataset_file).cases if c.id == case_id), None)
    if case is None:
        raise HTTPException(404, f"unknown case {case_id!r}")
    return case


def _entries_for(ctx: AppContext, ids: list[str]) -> list[dict[str, Any]]:
    pool = case_pool(ctx)
    unknown = [i for i in ids if i not in pool]
    if unknown:
        raise HTTPException(400, f"unknown case(s): {', '.join(unknown)}")
    return [pool[i]["entry"] for i in ids]


def _keep_in_data_dir(ctx: AppContext, pdf: Path) -> tuple[Path, bool]:
    """The run's PDF as a file in the data folder, and whether it was copied there now.

    Uploads are kept as ``<hash>-<name>``; in the data folder they get their own name back,
    unless a *different* PDF already has it: then the name gets the content hash, so a case
    never points at the wrong document.
    """
    data_dir = ctx.data_dir()
    if pdf.parent == data_dir:
        return pdf, False
    data = pdf.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    name = Path(pdf.name.split("-", 1)[-1])
    for candidate in (data_dir / name.name, data_dir / f"{name.stem}-{digest[:8]}{name.suffix}"):
        try:
            with candidate.open("xb") as out:  # exclusive: only one save copies it
                out.write(data)
            return candidate, True
        except FileExistsError:
            pass
        if hashlib.sha256(candidate.read_bytes()).hexdigest() == digest:
            return candidate, False
    raise HTTPException(409, f"{name.name}: a different document already has this name")


def _relative_to(path: Path, folder: Path) -> str:
    """``path`` as a suite file writes it: relative to the suite's folder where possible."""
    try:
        return Path(os.path.relpath(path, folder)).as_posix()
    except ValueError:  # another drive (Windows)
        return path.as_posix()
