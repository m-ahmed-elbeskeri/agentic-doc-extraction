"""Past eval runs: the saved ``eval_results.json`` files, summarised for the Runs page.

A run is either a report folder (``<reports>/<name>/eval_results.json``, listed by folder name)
or a baseline (``<baselines>/<stem>.json``, listed as ``baseline:<stem>``). Each file's summary is
kept until the file changes, so listing the runs again reads only new or changed files.
"""

from __future__ import annotations

import copy
import json
import logging
import shutil
import time
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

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


def summarize_run(name: str, data: dict[str, Any], created: str) -> dict[str, Any]:
    """One run's headline numbers from its results (a ``SuiteResult.to_dict()``)."""
    cases = data["cases"]
    costs: list[float | None] = [_cost(c).get("usd") for c in cases]
    priced = [c for c in costs if c is not None]
    return {
        "name": name,
        "baseline": name.startswith(BASELINE_PREFIX),  # a CI baseline, not a run of the app
        "strategy": data["strategy"],
        "dataset_name": data.get("dataset_name"),
        "config": data.get("config") or {},
        "passed": data["passed"],
        # Every case held to a gate (true when the run file does not say).
        "gated": data.get("gated", True),
        "elapsed_s": round(sum(c.get("elapsed_s") or 0 for c in cases), 2),
        # A run is priced only if every case is.
        "usd": round(sum(priced), 4) if len(priced) == len(costs) else None,
        "usd_estimated": any(_cost(c).get("estimated") for c in cases),
        "created": created,
        # The Runs page's "critical fields correct": the worst case's, so one bad form shows.
        "critical_accuracy": min((c["metrics"]["critical_accuracy"] for c in cases), default=None),
        "repeats": max((_repeats(c) for c in cases), default=1),
        "all_critical_right": _worst_all_critical(cases),
        "cases": [summarize_case(c) for c in cases],
    }


def _repeats(case: dict[str, Any]) -> int:
    """How many times a case ran (1 for a run saved before repeats existed)."""
    return int(case.get("repeats") or 1)


def _all_critical_right(case: dict[str, Any]) -> int:
    """Repeats of a case with every critical field right."""
    summary = case.get("summary") or {}
    if "all_critical_right" in summary:
        return int(summary["all_critical_right"])
    return int(case["metrics"]["critical_accuracy"] == 1.0)


def _worst_all_critical(cases: list[dict[str, Any]]) -> dict[str, int] | None:
    """``{"right": k, "of": n}`` for the case with the smallest share of its repeats that got
    every critical field right (None for a run with no cases)."""
    if not cases:
        return None
    worst = min(cases, key=lambda c: _all_critical_right(c) / _repeats(c))
    return {"right": _all_critical_right(worst), "of": _repeats(worst)}


def summarize_case(case: dict[str, Any]) -> dict[str, Any]:
    quality = case.get("review_quality") or {}
    return {
        "id": case["id"],
        "f1": case["metrics"]["f1"],
        "critical_accuracy": case["metrics"]["critical_accuracy"],
        "elapsed_s": case.get("elapsed_s"),
        "usd": _cost(case).get("usd"),
        "silent_errors": quality.get("silent_errors"),
        "trace_url": (case.get("trace") or {}).get("url"),
        "straight_through": (case.get("ops") or {}).get("review", {}).get("straight_through_rate"),
        # Whether the document still needs a person at all (None for runs before it was kept).
        "needs_person": (case.get("ops") or {}).get("review", {}).get("needs_person"),
        "errors": quality.get("errors"),
        "errors_flagged": quality.get("errors_flagged"),
        "repeats": _repeats(case),
        "all_critical_right": _all_critical_right(case),
    }


def run_name(path: Path) -> str:
    """The name a results file is listed under."""
    return path.parent.name if path.name == RESULTS_FILE else f"{BASELINE_PREFIX}{path.stem}"


def list_runs(reports_dir: Path, baselines_dir: Path) -> list[dict[str, Any]]:
    """Every saved run and baseline, newest first. One that cannot be read is logged and left
    out, so a corrupt or half-written file never hides the others."""
    files = [*reports_dir.glob(f"*/{RESULTS_FILE}"), *baselines_dir.glob("*.json")]
    runs = [summary for path in files if (summary := _summary(path)) is not None]
    return sorted(runs, key=lambda r: r["created"], reverse=True)


def _summary(path: Path) -> dict[str, Any] | None:
    try:
        stat = path.stat()
    except OSError:  # deleted since it was listed
        return None
    found = _cached_summary(str(path), stat.st_mtime, stat.st_size)
    return copy.deepcopy(found)  # the cached one stays as it was read


@lru_cache(maxsize=1024)
def _cached_summary(path: str, mtime: float, size: int) -> dict[str, Any] | None:
    """The summary of the results file at ``path``, read again only when its mtime or size
    changes; None (logged once) when it cannot be read or is not a results file."""
    file = Path(path)
    created = datetime.fromtimestamp(mtime).isoformat(timespec="seconds")
    try:
        return summarize_run(run_name(file), json.loads(file.read_text(encoding="utf-8")), created)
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


def _cost(case: dict[str, Any]) -> dict[str, Any]:
    cost: dict[str, Any] = (case.get("ops") or {}).get("cost", {})
    return cost
