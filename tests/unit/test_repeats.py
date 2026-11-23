"""Evaluating each case several times: fresh model calls, every repeat gated, the spread kept."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor.config import Settings
from agentic_extractor.evaluation import Suite
from agentic_extractor.evaluation.history import summarize_run
from agentic_extractor.evaluation.report import to_markdown
from agentic_extractor.evaluation.runner import run_suite
from agentic_extractor.pipeline import ExtractionPipeline
from agentic_extractor.vlm import VlmRequest
from tests.conftest import FakeVlm

ROOT = Path(__file__).resolve().parents[2]
SMALL = "small-digital-form"
GOLDEN = json.loads(
    (ROOT / "evals" / "golden" / "DataExtractionSmallForTest.golden.json").read_text("utf-8")
)


def _suite() -> Suite:
    return Suite.load(ROOT / "evals" / "suite.yaml")


def _varying() -> FakeVlm:
    """A model that reads every section right except, on its second pass over the document,
    the donor's surname (a critical field): as a real model may on another run."""
    seen: dict[str, int] = {}

    def respond(request: VlmRequest) -> dict[str, Any]:
        key = request.schema["required"][0]
        seen[key] = seen.get(key, 0) + 1
        section = json.loads(json.dumps(GOLDEN.get(key)))
        if key == "donor_details" and seen[key] == 2:
            section["surname"] = "Roe"
        return {key: section, "confidence": 0.95}

    return FakeVlm(respond)


def _vlm_settings(settings: Settings) -> Settings:
    out = settings.model_copy(deep=True)
    out.pipeline.strategy = "vlm"
    return out


def test_each_repeat_is_gated_and_the_case_shows_its_worst(
    settings: Settings, tmp_path: Path
) -> None:
    fake = _varying()
    result = run_suite(
        _suite(),
        _vlm_settings(settings),
        case_ids=[SMALL],
        repeats=3,
        pipeline_factory=lambda s: ExtractionPipeline(s, vlm_client=fake),
        outputs_dir=tmp_path / "outputs",
    )
    [case] = result.cases
    assert [r.score.f1 for r in case.repeat_results][1] < 1.0  # the second repeat misread
    assert case.shown_repeat == 2 and case.score.f1 < 1.0  # the worst is the one shown
    assert not case.passed and not result.passed  # one failing repeat fails the case
    assert case.failures and all(f.startswith("repeat 2: ") for f in case.failures)
    out = case.to_dict()
    assert out["repeats"] == 3 and len(out["per_repeat"]) == 3
    assert [r["passed"] for r in out["per_repeat"]] == [True, False, True]
    summary = out["summary"]
    assert summary["all_critical_right"] == 2 and summary["passed"] == 2
    assert summary["f1"]["max"] == 1.0 and summary["f1"]["min"] < 1.0
    assert not summary["identical"]
    assert set(summary) >= {
        "f1",
        "critical_accuracy",
        "silent_errors",
        "silent_critical_errors",
        "not_flagged",
        "usd",
        "elapsed_s",
        "all_critical_right",
    }
    # Each repeat's files; repeats 1 and 3 read the same, so the third shares the first's.
    files = [r["outputs"] for r in out["per_repeat"]]
    assert files[1]["report"] == f"outputs/{SMALL}.r2.report.json"
    assert (
        files[2]
        == files[0]
        == {
            "output": f"outputs/{SMALL}.r1.output.json",
            "report": f"outputs/{SMALL}.r1.report.json",
        }
    )
    assert not (tmp_path / "outputs" / f"{SMALL}.r3.output.json").exists()
    shown_files = out["per_repeat"][out["shown_repeat"] - 1]["outputs"]
    shown = json.loads((tmp_path / shown_files["output"]).read_text("utf-8"))
    assert shown["donor_details"]["surname"] == "Roe"
    report = to_markdown(result)
    assert "| `small-digital-form` | 3 |" in report and "2/3" in report
    assert "Shown: repeat 2 of 3, the worst by F1." in report


def test_repeats_never_reuse_a_cached_answer(settings: Settings, tmp_path: Path) -> None:
    """With repeats, the response cache is off: every repeat asks the model again."""
    settings = _vlm_settings(settings)
    settings.vlm.cache_dir = str(tmp_path / "vlm-cache")
    given: list[str | None] = []

    def factory(s: Settings) -> ExtractionPipeline:
        given.append(s.vlm.cache_dir)
        return ExtractionPipeline(s, vlm_client=fake)

    fake = _varying()
    run_suite(_suite(), settings, case_ids=[SMALL], repeats=2, pipeline_factory=factory)
    assert given == [None]
    assert len(fake.requests) == 2 * 2  # two sections, asked twice
    once = _varying()
    run_suite(
        _suite(),
        settings,
        case_ids=[SMALL],
        pipeline_factory=lambda s: ExtractionPipeline(s, vlm_client=once),
    )
    assert settings.vlm.cache_dir == str(tmp_path / "vlm-cache")  # the caller's left as it was


def test_offline_repeats_are_identical_and_the_report_says_so(settings: Settings) -> None:
    result = run_suite(_suite(), settings, case_ids=[SMALL], repeats=2)
    [case] = result.cases
    assert case.passed and case.to_dict()["summary"]["identical"]
    assert "All repeats of `small-digital-form` gave the same output" in to_markdown(result)
    summary = summarize_run("r", result.to_dict(), "2026-01-01T00:00:00")
    assert summary["repeats"] == 2 and summary["all_critical_right"] == {"right": 2, "of": 2}
    assert summary["critical_accuracy"] == 1.0


def test_one_run_keeps_its_shape_with_one_repeat(settings: Settings) -> None:
    """Old runs and the UI read the case's own fields; one repeat adds only the new keys."""
    [case] = run_suite(_suite(), settings, case_ids=[SMALL]).cases
    out = case.to_dict()
    assert out["repeats"] == 1 and out["shown_repeat"] == 1 and len(out["per_repeat"]) == 1
    assert out["per_repeat"][0]["metrics"] == out["metrics"]
    assert not case.repeat_results and case.failures == []


def test_a_run_saved_before_repeats_is_summarised_as_one_repeat() -> None:
    old = {
        "strategy": "rules",
        "passed": True,
        "cases": [
            {"id": "a", "metrics": {"f1": 1.0, "critical_accuracy": 1.0}},
            {"id": "b", "metrics": {"f1": 0.9, "critical_accuracy": 0.889}},
        ],
    }
    summary = summarize_run("old", old, "2026-01-01T00:00:00")
    assert summary["repeats"] == 1 and summary["critical_accuracy"] == 0.889
    assert summary["all_critical_right"] == {"right": 0, "of": 1}


@pytest.mark.parametrize("n", [0, 21])
def test_the_number_of_repeats_is_bounded(settings: Settings, n: int) -> None:
    with pytest.raises(ValueError, match="repeats must be 1 to 20"):
        run_suite(_suite(), settings, case_ids=[SMALL], repeats=n)


def test_a_repeated_runs_cost_and_time_are_one_pass_on_average_and_a_total() -> None:
    """Not the shown repeat's: each case's mean over its repeats, and every repeat added up."""
    case = {
        "id": "a",
        "metrics": {"f1": 1.0, "critical_accuracy": 1.0},
        "elapsed_s": 9.0,  # the shown repeat's
        "ops": {"cost": {"usd": 0.05}},
        "repeats": 2,
        "per_repeat": [
            {"cost": {"usd": 0.05}, "elapsed_s": 9.0},
            {"cost": {"usd": 0.03}, "elapsed_s": 5.0},
        ],
        "summary": {
            "usd": {"mean": 0.04, "min": 0.03, "max": 0.05},
            "elapsed_s": {"mean": 7.0, "min": 5.0, "max": 9.0},
            "all_critical_right": 2,
        },
    }
    run = summarize_run("r", {"strategy": "hybrid", "passed": True, "cases": [case]}, "t")
    assert (run["usd"], run["usd_total"]) == (0.04, 0.08)
    assert (run["elapsed_s"], run["elapsed_total_s"]) == (7.0, 14.0)
    assert (run["cases"][0]["usd"], run["cases"][0]["usd_total"]) == (0.04, 0.08)


def test_a_reused_out_dir_keeps_no_case_files_of_an_earlier_run(
    settings: Settings, tmp_path: Path
) -> None:
    outputs = tmp_path / "outputs"
    outputs.mkdir()
    stale = [outputs / f"{SMALL}.r2.report.json", outputs / "other-case.output.json"]
    for path in stale:
        path.write_text("{}", encoding="utf-8")
    notes = outputs / "notes.txt"  # not a file a run writes: left alone
    notes.write_text("mine", encoding="utf-8")
    offline = settings.model_copy(deep=True)
    offline.pipeline.strategy = "rules"
    run_suite(_suite(), offline, case_ids=[SMALL], outputs_dir=outputs)
    assert not any(p.exists() for p in stale) and notes.exists()
    assert sorted(p.name for p in outputs.glob("*.json")) == [
        f"{SMALL}.output.json",
        f"{SMALL}.report.json",
    ]
