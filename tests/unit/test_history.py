"""Summaries of past eval runs (the Runs page)."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor.evaluation import history
from agentic_extractor.evaluation.history import find_run, list_runs, summarize_run


def spread(value: float | None) -> dict[str, float] | None:
    return None if value is None else {"mean": value, "min": value, "max": value}


def case(
    case_id: str, usd: float | None, *, estimated: bool = False, ops: bool = True
) -> dict[str, Any]:
    """A saved case of one repeat, as a run writes it."""
    quality = {"silent_errors": 1, "errors": 3, "errors_flagged": 2}
    cost = {"usd": usd, "estimated": estimated}
    return {
        "id": case_id,
        "input": "a.pdf",
        "strategy": "hybrid",
        "passed": True,
        "gate": "hybrid",
        "thresholds": None,
        "failures": [],
        "regressions": [],
        "metrics": {"f1": 0.9, "critical_accuracy": 1.0},
        "schema_valid": True,
        "schema_errors": [],
        "issue_counts": {},
        "elapsed_s": 1.25,
        "vlm_usage": {},
        "ops": {"cost": cost, "review": {"not_flagged_rate": 0.8}} if ops else {},
        "review_quality": quality,
        "trace": {"url": "http://trace/1"},
        "fields": [],
        "repeats": 1,
        "shown_repeat": 1,
        "per_repeat": [
            {
                "repeat": 1, "passed": True, "failures": [], "regressions": [],
                "metrics": {"f1": 0.9, "critical_accuracy": 1.0}, "review_quality": quality,
                "cost": cost if ops else {}, "elapsed_s": 1.25, "outputs": {},
            }
        ],
        "summary": {
            "f1": spread(0.9), "critical_accuracy": spread(1.0), "silent_errors": spread(1),
            "silent_critical_errors": None, "not_flagged": spread(0.8 if ops else None),
            "usd": spread(usd if ops else None), "elapsed_s": spread(1.25),
            "all_critical_right": 1, "passed": 1, "identical": True,
        },
    }  # fmt: skip


def results(*cases: dict[str, Any]) -> dict[str, Any]:
    return {
        "dataset_name": "s",
        "strategy": "hybrid",
        "passed": True,
        "gated": True,
        "config": {},
        "cases": list(cases),
    }


def test_summary_adds_up_cases() -> None:
    summary = summarize_run(
        "r", results(case("a", 0.01), case("b", 0.02, estimated=True)), "2025-01-01T00:00:00"
    )
    assert summary["usd"] == 0.03 and summary["usd_estimated"]
    assert summary["elapsed_s"] == 2.5 and summary["config"] == {}
    assert summary["cases"][0] == {
        "id": "a",
        "f1": 0.9,
        "critical_accuracy": 1.0,
        "elapsed_s": 1.25,
        "elapsed_total_s": 1.25,  # one run: its own
        "usd": 0.01,
        "usd_total": 0.01,
        "silent_errors": 1,
        "trace_url": "http://trace/1",
        "not_flagged": 0.8,
        "needs_person": None,  # not in this run's review figures
        "errors": 3,
        "errors_flagged": 2,
        "repeats": 1,
        "all_critical_right": 1,
    }


def test_a_run_with_an_unpriced_case_is_unpriced() -> None:
    assert summarize_run("r", results(case("a", 0.01), case("b", None)), "t")["usd"] is None


def test_summary_of_a_case_without_ops() -> None:
    """A case whose extraction failed has no operational figures."""
    summary = summarize_run("r", results(case("a", None, ops=False)), "t")
    assert summary["usd"] is None and summary["cases"][0]["not_flagged"] is None


def test_runs_and_baselines_are_listed_newest_first_and_found(tmp_path: Path) -> None:
    reports, baselines = tmp_path / "reports", tmp_path / "baselines"
    (reports / "older").mkdir(parents=True)
    (reports / "newer").mkdir()
    baselines.mkdir()
    for path, mtime in (
        (reports / "older" / "eval_results.json", 1_000),
        (reports / "newer" / "eval_results.json", 3_000),
        (baselines / "rules.json", 2_000),
    ):
        path.write_text(json.dumps(results(case("a", 0.0))), encoding="utf-8")
        os.utime(path, (mtime, mtime))
    runs = list_runs(reports, baselines)
    assert [r["name"] for r in runs] == ["newer", "baseline:rules", "older"]
    assert [r["baseline"] for r in runs] == [False, True, False]  # the app needs no name rule
    assert find_run(reports, baselines, "baseline:rules") == (baselines / "rules.json").resolve()
    assert find_run(reports, baselines, "newer") is not None
    (tmp_path / "outside").mkdir()
    (tmp_path / "outside" / "eval_results.json").write_text("{}", encoding="utf-8")
    for missing in ("nope", "baseline:nope", "../outside", "baseline:../outside/eval_results"):
        assert find_run(reports, baselines, missing) is None


def test_a_run_that_cannot_be_read_is_left_out_and_logged(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    reports, baselines = tmp_path / "reports", tmp_path / "baselines"
    for name, text in (
        ("good", json.dumps(results(case("a", 0.0)))),
        ("corrupt", '{"cases": ['),  # half-written
        ("not-results", json.dumps({"cases": "?"})),
        ("a-list", "[]"),
    ):
        (reports / name).mkdir(parents=True)
        (reports / name / "eval_results.json").write_text(text, encoding="utf-8")
    baselines.mkdir()
    with caplog.at_level(logging.WARNING, logger=history.__name__):
        assert [r["name"] for r in list_runs(reports, baselines)] == ["good"]
    assert all(name in caplog.text for name in ("corrupt", "not-results", "a-list"))


def test_each_summary_is_read_once_until_its_file_changes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    reports, baselines = tmp_path / "reports", tmp_path / "baselines"
    (reports / "run").mkdir(parents=True)
    baselines.mkdir()
    path = reports / "run" / "eval_results.json"
    path.write_text(json.dumps(results(case("a", 0.0))), encoding="utf-8")
    reads: list[str] = []
    real = history.summarize_run

    def counted(name: str, data: Any, created: str) -> dict[str, Any]:
        reads.append(name)
        return real(name, data, created)

    monkeypatch.setattr(history, "summarize_run", counted)

    first = list_runs(reports, baselines)
    first[0]["cases"].clear()  # a caller changing its copy changes nothing cached
    assert list_runs(reports, baselines)[0]["cases"] != []
    assert reads == ["run"]

    path.write_text(json.dumps(results(case("a", 0.0), case("b", 0.0))), encoding="utf-8")
    assert len(list_runs(reports, baselines)[0]["cases"]) == 2  # changed: read again
    assert reads == ["run", "run"]


def test_only_the_oldest_app_runs_past_the_limit_are_pruned(tmp_path: Path) -> None:
    reports = tmp_path / "reports"
    names = [f"app-20261120-1000{n:02d}-ab{n:02d}-offline" for n in range(5)]
    for name in [*names, "latest", "handoff-cascade"]:  # the last two: saved by `agx eval`
        (reports / name).mkdir(parents=True)
        (reports / name / history.RESULTS_FILE).write_text("{}", encoding="utf-8")
    (reports / "app-20261121-000000-ffff-offline").mkdir()  # still being written: no results

    assert history.prune_runs(reports, keep=3) == names[1::-1]
    left = sorted(p.name for p in reports.iterdir())
    assert left == sorted(
        [*names[2:], "latest", "handoff-cascade", "app-20261121-000000-ffff-offline"]
    )
    assert history.prune_runs(reports, keep=3) == []


def test_an_app_run_that_never_finished_is_removed_once_it_is_a_day_old(tmp_path: Path) -> None:
    reports = tmp_path / "reports"
    going, dead = reports / "app-20261123-100000-aaaa-x", reports / "app-20261120-100000-bbbb-x"
    for folder in (going, dead):
        (folder / "outputs").mkdir(parents=True)
    day_and_a_bit = 25 * 3600
    old = dead.stat().st_mtime - day_and_a_bit
    os.utime(dead, (old, old))
    history.prune_runs(reports, keep=10)
    assert going.exists() and not dead.exists()


def test_a_run_is_dated_by_when_it_says_it_was_made_not_by_its_files_time(
    tmp_path: Path,
) -> None:
    """A fresh clone's files are all as old as the clone; a run that says when it was made is
    dated by that (in local time, as a file's time is shown)."""
    from datetime import datetime

    reports, baselines = tmp_path / "reports", tmp_path / "baselines"
    (reports / "dated").mkdir(parents=True)
    (reports / "undated").mkdir()
    baselines.mkdir()
    made = "2026-11-23T09:30:00+00:00"
    dated = {**results(case("a", 0.0)), "schema_version": 2, "created_at": made}
    (reports / "dated" / "eval_results.json").write_text(json.dumps(dated), encoding="utf-8")
    undated = reports / "undated" / "eval_results.json"
    undated.write_text(json.dumps(results(case("a", 0.0))), encoding="utf-8")
    os.utime(undated, (1_000, 1_000))
    runs = {r["name"]: r["created"] for r in list_runs(reports, baselines)}
    local = datetime.fromisoformat(made).astimezone().replace(tzinfo=None)
    assert runs["dated"] == local.isoformat(timespec="seconds")
    assert runs["undated"] == datetime.fromtimestamp(1_000).isoformat(timespec="seconds")
