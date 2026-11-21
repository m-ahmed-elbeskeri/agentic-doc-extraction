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


def case(case_id: str, usd: float | None, *, estimated: bool = False) -> dict[str, Any]:
    return {
        "id": case_id,
        "metrics": {"f1": 0.9, "critical_accuracy": 1.0},
        "elapsed_s": 1.25,
        "ops": {
            "cost": {"usd": usd, "estimated": estimated},
            "review": {"straight_through_rate": 0.8},
        },
        "review_quality": {"silent_errors": 1, "errors": 3, "errors_flagged": 2},
        "trace": {"url": "http://trace/1"},
    }


def results(*cases: dict[str, Any]) -> dict[str, Any]:
    return {
        "suite": "s",
        "strategy": "hybrid",
        "passed": True,
        "config": None,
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
        "usd": 0.01,
        "silent_errors": 1,
        "trace_url": "http://trace/1",
        "straight_through": 0.8,
        "needs_person": None,  # a run from before the figure was kept
        "errors": 3,
        "errors_flagged": 2,
    }


def test_a_run_with_an_unpriced_case_is_unpriced() -> None:
    assert summarize_run("r", results(case("a", 0.01), case("b", None)), "t")["usd"] is None


def test_summary_of_a_case_without_ops() -> None:
    bare = {"id": "a", "metrics": {"f1": 0.0, "critical_accuracy": 0.0}}
    summary = summarize_run("r", results(bare), "t")
    assert summary["usd"] is None and summary["cases"][0]["straight_through"] is None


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

    def counted(name: str, data: dict[str, Any], created: str) -> dict[str, Any]:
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


def test_a_run_saved_under_the_old_names_reads_under_the_new_ones() -> None:
    """Before the rename a run said `suite` for its dataset's name and `config.dataset` for its
    file; both are read either way, and the newer name wins when a file has both."""
    old = {**results(case("a", 0.01)), "config": {"dataset": "suite.yaml", "file": "x.yaml"}}
    new = history.current_names(old)
    assert new["dataset_name"] == "s" and "suite" not in new
    assert new["config"] == {"dataset_file": "suite.yaml", "file": "x.yaml"}
    assert old["suite"] == "s" and old["config"]["dataset"] == "suite.yaml"  # not changed
    assert history.current_names(new) == new
    summary = summarize_run("r", old, "t")
    assert summary["dataset_name"] == "s" and summary["config"]["dataset_file"] == "suite.yaml"
