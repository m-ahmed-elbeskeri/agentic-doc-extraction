"""The datasets on disk, for the dataset routes: the cases every suite file holds, a case's
golden file and pages, and keeping a run's PDF in the data folder when it becomes a case."""

from __future__ import annotations

import contextlib
import hashlib
import json
import logging
import os
import shutil
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from agentic_extractor.core.field_paths import flatten
from agentic_extractor.errors import ConfigError, Conflict, Gone, NotFound
from agentic_extractor.evaluation import Case, Suite
from agentic_extractor.evaluation.suite_edit import new_suite, raw_cases
from agentic_extractor.files import FileVersion, file_version
from agentic_extractor.reading.pdf import page_count
from agentic_extractor.server.context import AppContext

log = logging.getLogger(__name__)

APP_CASES = "app-cases.yaml"


def app_cases(ctx: AppContext) -> Path:
    """The dataset a Playground case is saved to when none is named, made on first use."""
    path = ctx.suite_path().parent / APP_CASES
    # It may exist already (or another save made it a moment ago).
    with contextlib.suppress(ValueError):
        new_suite(
            path,
            "Saved from the app",
            "Cases saved from the Playground. Not gated: give a case its gates once its label "
            "has been checked, then move it to a gated dataset.",
            None,
            [],
        )
    return path


def dataset_summary(ctx: AppContext, name: str, path: Path, s: Suite) -> dict[str, Any]:
    per_case = [case_stats(c) for c in s.cases]
    return {
        "file": name,
        "name": s.name,
        "description": s.description,
        "cases": len(s.cases),
        "pages": sum(p for p, _ in per_case),
        "fields": sum(f for _, f in per_case),
        "critical_fields": len(s.critical_for(ctx.form_of(s))),
        "default": path == ctx.suite_path(),
        "modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds"),
    }


def case_pool(ctx: AppContext) -> dict[str, dict[str, Any]]:
    """Every case in any dataset, by id; the first dataset (the default) wins a clash."""
    pool: dict[str, dict[str, Any]] = {}
    for name, (path, s) in ctx.index.datasets().items():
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
    return _pages(_version(case.input)), _golden(case)[0]


def _golden(case: Case) -> tuple[int, tuple[str, ...]]:
    """(labelled fields, sections with an answer) of a case's golden file."""
    return _golden_stats(_version(case.golden))


# Both cached until the file changes (file_version is the key); None is a missing file.
@lru_cache(maxsize=256)
def _golden_stats(version: FileVersion | None) -> tuple[int, tuple[str, ...]]:
    """A golden file that cannot be read counts as none (logged): one bad file must not stop
    the datasets page from listing the rest."""
    if version is None:
        return 0, ()
    try:
        doc = json.loads(Path(version[0]).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        log.warning("golden file %s cannot be read: %s", version[0], exc)
        return 0, ()
    if not isinstance(doc, dict):
        log.warning("golden file %s is not a JSON object", version[0])
        return 0, ()
    fields = sum(1 for _, v in flatten(doc) if v is not None)
    return fields, tuple(k for k, v in doc.items() if v)


@lru_cache(maxsize=256)
def _pages(version: FileVersion | None) -> int:
    """A PDF that cannot be read counts as no pages (logged), as a missing one does."""
    if version is None:
        return 0
    try:
        return page_count(version[0])
    except (OSError, ValueError) as exc:  # damaged or encrypted: UnreadablePdf is a ValueError
        log.warning("PDF %s cannot be read: %s", version[0], exc)
        return 0


def _version(path: Path) -> FileVersion | None:
    return file_version(path) if path.exists() else None


def case_detail(case: Case) -> dict[str, Any]:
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


def find_case(ctx: AppContext, dataset_file: str | None, case_id: str) -> Case:
    case = next((c for c in ctx.index.load_suite(dataset_file).cases if c.id == case_id), None)
    if case is None:
        raise NotFound(f"unknown case {case_id!r}")
    return case


def entries_for(ctx: AppContext, ids: list[str]) -> list[dict[str, Any]]:
    pool = case_pool(ctx)
    unknown = [i for i in ids if i not in pool]
    if unknown:
        raise ConfigError(f"unknown case(s): {', '.join(unknown)}")
    return [pool[i]["entry"] for i in ids]


def keep_in_data_dir(ctx: AppContext, pdf: Path) -> tuple[Path, bool]:
    """The run's PDF as a file in the data folder, and whether it was copied there now.

    A PDF already in the data folder (any subfolder) stays where it is. Uploads are kept as
    ``<hash>-<name>`` and get their own name back; any other PDF keeps its name. Where a
    *different* PDF already has that name, the name gets the content hash, so a case never
    points at the wrong document.
    """
    data_dir = ctx.data_dir()
    if pdf.resolve().is_relative_to(data_dir.resolve()):
        return pdf, False
    try:
        data = pdf.read_bytes()
    except FileNotFoundError as exc:  # an upload older than AGX_UPLOAD_KEEP_DAYS is deleted
        raise Gone(f"{pdf.name} is no longer kept on the server: run the extraction again") from exc
    digest = hashlib.sha256(data).hexdigest()
    name = Path(ctx.uploads.own_name(pdf) if ctx.uploads.holds(pdf) else pdf.name)
    for candidate in (data_dir / name.name, data_dir / f"{name.stem}-{digest[:8]}{name.suffix}"):
        try:
            with candidate.open("xb") as out:  # exclusive: only one save copies it
                out.write(data)
            return candidate, True
        except FileExistsError:
            pass
        if hashlib.sha256(candidate.read_bytes()).hexdigest() == digest:
            return candidate, False
    raise Conflict(f"{name.name}: a different document already has this name")


TRASH = ".deleted"


def move_to_trash(path: Path) -> Path:
    """Move a suite file into the ``.deleted`` folder beside it, under a name no earlier
    deletion has (``mine.yaml``, then ``mine.2.yaml``); where it went."""
    trash = path.parent / TRASH
    trash.mkdir(exist_ok=True)
    target, n = trash / path.name, 1
    while target.exists():
        n += 1
        target = trash / f"{path.stem}.{n}{path.suffix}"
    path.replace(target)
    return target


HISTORY = ".history"


def keep_previous(path: Path) -> Path | None:
    """Copy ``path`` (a golden file about to be overwritten) into the ``.history`` folder beside
    it, named with the time (``x.golden.20261123-101500.json``); the copy, or None if there was
    no file. A label changed in the app can be put back by hand."""
    if not path.is_file():
        return None
    history = path.parent / HISTORY
    history.mkdir(exist_ok=True)
    stem, suffix = path.name.removesuffix(".json"), ".json"
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target, n = history / f"{stem}.{stamp}{suffix}", 1
    while target.exists():  # two saves in one second
        n += 1
        target = history / f"{stem}.{stamp}-{n}{suffix}"
    shutil.copy2(path, target)
    return target


def relative_to(path: Path, folder: Path) -> str:
    """``path`` as a suite file writes it: relative to the suite's folder where possible."""
    try:
        return Path(os.path.relpath(path, folder)).as_posix()
    except ValueError:  # another drive (Windows)
        return path.as_posix()
