from __future__ import annotations

from types import SimpleNamespace

import pytest

from agentic_extractor.config import Settings
from agentic_extractor.evaluation.compare import Status
from agentic_extractor.metrics import flagged_paths, review_quality, run_metrics
from agentic_extractor.types import FieldCandidate, Issue, Severity


def _state(*, usage: dict | None = None, settings: Settings | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        pages=[SimpleNamespace(has_text_layer=False), SimpleNamespace(has_text_layer=True)],
        candidates={
            "a.x": FieldCandidate("a.x", "1", 0.95, "rules"),
            "a.y": FieldCandidate("a.y", "2", 0.60, "rules", notes=["repaired"], repairs=1),
            "a.w": FieldCandidate("a.w", "3", 0.99, "rules", notes=["tick-box ink ratio 0.03"]),
            "a.z": FieldCandidate("a.z", None, 0.0, "rules"),
        },
        issues=[
            Issue(Severity.INFO, "LOW_CONFIDENCE", "low", "a.y"),
            Issue(Severity.INFO, "BENEFICIARY_ADULT", "fyi", "a.x"),
            Issue(Severity.WARNING, "MISSING_FIELD", "none read", "a.z"),
        ],
        timings={"ocr": 3.0, "layout": 0.5},
        usage=usage or {},
        settings=settings or Settings(),
    )


def test_flagged_paths_ignore_plain_info() -> None:
    assert flagged_paths(_state()) == ["a.y", "a.z"]  # type: ignore[arg-type]


def test_offline_run_costs_nothing() -> None:
    m = run_metrics(_state(), 4.0)  # type: ignore[arg-type]
    assert m["cost"]["usd"] == 0.0 and m["cost"]["priced"]
    assert m["latency"] == {
        "total_s": 4.0,
        "per_page_s": 2.0,
        "pages_per_minute": 30.0,
        "slowest_agent": {"agent": "ocr", "s": 3.0},
    }
    assert m["pages"] == {"total": 2, "ocr": 1, "text_layer": 1}
    review = m["review"]
    assert review["fields_extracted"] == 3
    assert review["fields_flagged"] == 1  # a.z is flagged but has no value
    assert review["straight_through_rate"] == 0.667
    assert review["repaired_fields"] == 1  # a.w has an evidence note, not a repair


def test_cost_counts_billed_tokens_only() -> None:
    usage = {
        "vlm_reviewer": {
            "requests": 2,
            "cached": 1,
            "input_tokens": 2_000_000,
            "output_tokens": 200_000,
            "billed_input_tokens": 1_000_000,
            "billed_output_tokens": 100_000,
            "model": "claude-opus-5-5",
        }
    }
    cost = run_metrics(_state(usage=usage), 1.0)["cost"]  # type: ignore[arg-type]
    assert cost["usd"] == pytest.approx(4.0 + 2.0)
    assert cost["usd_per_page"] == pytest.approx(3.0)
    assert cost["model_requests"] == 2 and cost["cached_requests"] == 1


def test_unpriced_model_reports_none() -> None:
    settings = Settings.model_validate(
        {"vlm": {"price_input_per_mtok": None, "price_output_per_mtok": None}}
    )
    usage = {
        "v": {"requests": 1, "cached": 0, "input_tokens": 10, "output_tokens": 5, "model": "m"}
    }
    cost = run_metrics(_state(usage=usage, settings=settings), 1.0)["cost"]  # type: ignore[arg-type]
    assert cost["usd"] is None and not cost["priced"]


def test_review_quality_separates_caught_and_silent_errors() -> None:
    f = lambda path, status: SimpleNamespace(path=path, status=status)  # noqa: E731
    fields = [
        f("ok.flagged", Status.CORRECT),
        f("ok.clean", Status.CORRECT),
        f("bad.flagged", Status.WRONG),
        f("bad.silent", Status.WRONG),
        f("gone.flagged", Status.MISSING),
    ]
    rq = review_quality(fields, ["ok.flagged", "bad.flagged", "gone.flagged"])
    assert rq["errors"] == 3
    assert rq["errors_flagged"] == 2
    assert rq["silent_errors"] == 1
    assert rq["silent_error_paths"] == ["bad.silent"]
    assert rq["error_detection_rate"] == pytest.approx(0.667, abs=1e-3)
    assert rq["flag_precision"] == pytest.approx(0.667, abs=1e-3)
    assert rq["auto_accept_accuracy"] == 0.5  # ok.clean right, bad.silent wrong
