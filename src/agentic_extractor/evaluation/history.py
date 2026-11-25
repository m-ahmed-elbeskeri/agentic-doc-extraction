"""Past eval runs: the saved ``eval_results.json`` files, summarised for the Runs page.

A run is either a report folder (``<reports>/<name>/eval_results.json``, listed by folder name)
or a baseline (``<baselines>/<stem>.json``, listed as ``baseline:<stem>``). Each file's summary is
kept until the file changes, so listing the runs again reads only new or changed files.
"""

from __future__ import annotations

import copy
import logging
import shutil
import time
from collections.abc import Mapping
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from agentic_extractor.evaluation.results import (
    EvalResults,
    SavedCase,
    load_results,
    results_from,
)
from agentic_extractor.files import FileVersion, file_version
from agentic_extractor.metrics import not_flagged_rate

log = logging.getLogger(__name__)

RESULTS_FILE = "eval_results.json"
BASELINE_PREFIX = "baseline:"
APP_RUN_PREFIX = "app-"  # the runs the web app saves: app-<date>-<time>-<id>-<profile>
UNFINISHED_AFTER_S = 24 * 3600  # an app run with no results this old never finished


def prune_runs(reports_dir: Path, keep: int) -> list[str]:
    """Delete the web app's oldest saved runs past the newest ``keep``; the names deleted.

    Only finished ``app-*`` folders count (their names start with the time they were made).
    Runs saved by ``agx eval``, a run still being written and the baselines (kept beside the
    suite, not here) are never touched. An ``app-*`` folder with no results that has not
    changed for :data:`UNFINISHED_AFTER_S` is a run that never finished (the server stopped
    under it): it is deleted too.
    """
    stale = time.time() - UNFINISHED_AFTER_S
    for left in reports_dir.glob(f"{APP_RUN_PREFIX}*"):
        try:
            if not (left / RESULTS_FILE).exists() and left.stat().st_mtime < stale:
                shutil.rmtree(left, ignore_errors=True)
        except OSError:
            continue
    finished = sorted(
        (p for p in reports_dir.glob(f"{APP_RUN_PREFIX}*") if (p / RESULTS_FILE).is_file()),
        key=lambda p: p.name,
        reverse=True,
    )
    pruned = finished[keep:]
    for path in pruned:
        shutil.rmtree(path, ignore_errors=True)
    if pruned:
        log.info(
            "pruned %d old eval run(s) from %s (AGX_REPORTS_KEEP=%d)",
            len(pruned),
            reports_dir,
            keep,
        )
    return [p.name for p in pruned]


def summarize_run(name: str, data: EvalResults | Mapping[str, Any], created: str) -> dict[str, Any]:
    """One run's headline numbers from its results (read with :func:`results_from` when given
    as the file's JSON).

    ``usd`` and ``elapsed_s`` are one pass over the dataset: each case's mean over its repeats
    (its one run, when it ran once), added up. ``usd_total`` and ``elapsed_total_s`` are every
    repeat of every case, what the run as a whole cost and took."""
    results = data if isinstance(data, EvalResults) else results_from(data, name)
    cases = results.cases
    costs: list[float | None] = [_case_usd(c) for c in cases]
    priced = [c for c in costs if c is not None]
    totals: list[float | None] = [_case_usd_total(c) for c in cases]
    priced_totals = [c for c in totals if c is not None]
    return {
        "name": name,
        "baseline": name.startswith(BASELINE_PREFIX),  # a CI baseline, not a run of the app
        "strategy": results.strategy,
        "dataset_name": results.dataset_name,
        "config": results.config,
        "passed": results.passed,
        "gated": results.gated,  # every case held to a gate
        "elapsed_s": round(sum(_case_elapsed(c) for c in cases), 2),
        "elapsed_total_s": round(sum(_case_elapsed_total(c) for c in cases), 2),
        # A run is priced only if every case is.
        "usd": round(sum(priced), 4) if len(priced) == len(costs) else None,
        "usd_total": round(sum(priced_totals), 4) if len(priced_totals) == len(totals) else None,
        "usd_estimated": any(_cost(c).get("estimated") for c in cases),
        "created": created,
        # The Runs page's "critical fields correct": the worst case's, so one bad form shows.
        "critical_accuracy": min((c.metrics["critical_accuracy"] for c in cases), default=None),
        "repeats": max((c.repeats for c in cases), default=1),
        "all_critical_right": _worst_all_critical(cases),
        "cases": [summarize_case(c) for c in cases],
    }


def _case_usd(case: SavedCase) -> float | None:
    """What one run of the case cost, on average over its repeats; None if unpriced."""
    return case.summary.usd.mean if case.summary.usd is not None else None


def _case_usd_total(case: SavedCase) -> float | None:
    """What every repeat of the case cost together; None if any repeat is unpriced."""
    costs = [r.cost.get("usd") for r in case.per_repeat]
    priced = [float(c) for c in costs if c is not None]
    return float(sum(priced)) if len(priced) == len(costs) else None


def _case_elapsed(case: SavedCase) -> float:
    """How long one run of the case took, on average over its repeats."""
    spread = case.summary.elapsed_s
    return spread.mean if spread is not None else case.elapsed_s


def _case_elapsed_total(case: SavedCase) -> float:
    return float(sum(r.elapsed_s for r in case.per_repeat))


def _worst_all_critical(cases: list[SavedCase]) -> dict[str, int] | None:
    """``{"right": k, "of": n}`` for the case with the smallest share of its repeats that got
    every critical field right (None for a run with no cases)."""
    if not cases:
        return None
    worst = min(cases, key=lambda c: c.summary.all_critical_right / c.repeats)
    return {"right": worst.summary.all_critical_right, "of": worst.repeats}


def summarize_case(case: SavedCase) -> dict[str, Any]:
    quality = case.review_quality
    review = case.ops.get("review") or {}
    return {
        "id": case.id,
        "f1": case.metrics["f1"],
        "critical_accuracy": case.metrics["critical_accuracy"],
        # One run's, on average over the repeats; the totals are every repeat's.
        "elapsed_s": round(_case_elapsed(case), 2),
        "elapsed_total_s": round(_case_elapsed_total(case), 2),
        "usd": _case_usd(case),
        "usd_total": _case_usd_total(case),
        "silent_errors": quality.get("silent_errors"),
        "trace_url": case.trace.get("url"),
        "not_flagged": not_flagged_rate(review),
        "needs_person": review.get("needs_person"),  # whether the form still needs a person
        "errors": quality.get("errors"),
        "errors_flagged": quality.get("errors_flagged"),
        "repeats": case.repeats,
        "all_critical_right": case.summary.all_critical_right,
    }


def run_name(path: Path) -> str:
    """The name a results file is listed under."""
    return path.parent.name if path.name == RESULTS_FILE else f"{BASELINE_PREFIX}{path.stem}"


def list_runs(reports_dir: Path, baselines_dir: Path) -> list[dict[str, Any]]:
    """Every saved run and baseline, newest first. One that cannot be read is logged and left
    out, so a corrupt or half-written file never hides the others."""
    files = [*reports_dir.glob(f"*/{RESULTS_FILE}"), *baselines_dir.glob("*.json")]
    runs = [summary for path in files if (summary := _summary(path)) is not None]
    # Runs made at the same second (or baselines dated by a fresh clone's files) by name, so
    # the order does not depend on how the file system lists them.
    by_name = sorted(runs, key=lambda r: r["name"])
    return sorted(by_name, key=lambda r: r["created"], reverse=True)


def _summary(path: Path) -> dict[str, Any] | None:
    try:
        version = file_version(path)
    except OSError:  # deleted since it was listed
        return None
    found = _cached_summary(version)
    return copy.deepcopy(found)  # the cached one stays as it was read


@lru_cache(maxsize=1024)
def _cached_summary(version: FileVersion) -> dict[str, Any] | None:
    """The summary of a results file, read again only when it changes; None (logged once)
    when it cannot be read or is not a results file."""
    path, mtime_ns, _ = version
    file = Path(path)
    try:
        results = load_results(file)
        # When the run was made, as it says (local time, as the file's time is shown); a run
        # saved before it said is dated by its file (a fresh clone's are all its checkout's).
        made = (
            datetime.fromisoformat(results.created_at).astimezone()
            if results.created_at
            else datetime.fromtimestamp(mtime_ns / 1e9)
        )
        created = made.replace(tzinfo=None).isoformat(timespec="seconds")
        return summarize_run(run_name(file), results, created)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        log.warning(
            "left out of the runs: %s cannot be read (%s: %s)", path, type(exc).__name__, exc
        )
        return None


def find_run(reports_dir: Path, baselines_dir: Path, name: str) -> Path | None:
    """The results file of run ``name``; None if there is none (or the name leaves the folder)."""
    if name.startswith(BASELINE_PREFIX):
        base = baselines_dir.resolve()
        path = base / f"{name.removeprefix(BASELINE_PREFIX)}.json"
    else:
        base = reports_dir.resolve()
        path = base / name / RESULTS_FILE
    path = path.resolve()
    return path if base in path.parents and path.exists() else None


def _cost(case: SavedCase) -> dict[str, Any]:
    cost: dict[str, Any] = case.ops.get("cost") or {}
    return cost
