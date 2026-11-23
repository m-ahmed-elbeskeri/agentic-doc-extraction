from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from agentic_extractor.config import Settings
from agentic_extractor.core.records import FieldCandidate, Issue, IssueCode, Severity
from agentic_extractor.evaluation.compare import FieldResult, Status, review_quality
from agentic_extractor.forms import form_contract
from agentic_extractor.forms.aj_bell_bare_trust import BareTrustCode
from agentic_extractor.metrics import flagged_paths, run_metrics
from agentic_extractor.pipeline import ExtractionPipeline
from agentic_extractor.vlm.prices import Prices, prices_for


def scored(path: str, status: Status) -> FieldResult:
    """A scored field: only its path and status matter here."""
    return FieldResult(path, None, None, status, 0.0, critical=False)


def _state(
    *, usage: dict[str, Any] | None = None, settings: Settings | None = None
) -> SimpleNamespace:
    return SimpleNamespace(
        pages=[SimpleNamespace(has_text_layer=False), SimpleNamespace(has_text_layer=True)],
        candidates={
            "a.x": FieldCandidate("a.x", "1", 0.95, "rules"),
            "a.y": FieldCandidate("a.y", "2", 0.60, "rules", notes=["repaired"], repairs=1),
            "a.w": FieldCandidate("a.w", "3", 0.99, "rules", notes=["tick-box ink ratio 0.03"]),
            "a.z": FieldCandidate("a.z", None, 0.0, "rules"),
        },
        issues=[
            Issue(Severity.WARNING, IssueCode.LOW_CONFIDENCE, "low", "a.y"),
            Issue(Severity.INFO, BareTrustCode.BENEFICIARY_ADULT, "fyi", "a.x"),
            Issue(Severity.WARNING, IssueCode.MISSING_FIELD, "none read", "a.z"),
        ],
        timings={"ocr": 3.0, "layout": 0.5},
        usage=usage or {},
        settings=settings or Settings(),
        form=form_contract("aj_bell_bare_trust"),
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
    assert review["not_flagged_rate"] == 0.667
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
            "price_input_per_mtok": 4.0,  # recorded with the usage, as the agent priced it
            "price_output_per_mtok": 20.0,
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
    f = scored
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


def test_an_issue_on_a_section_flags_every_field_in_it() -> None:
    from agentic_extractor.metrics import is_flagged

    flagged = {"trustee_details[0]", "donor_details.surname"}
    assert is_flagged("trustee_details[0].email_address", flagged)
    assert is_flagged("donor_details.surname", flagged)
    assert not is_flagged("trustee_details[1].email_address", flagged)
    assert not is_flagged("donor_details.surname_at_birth", flagged)  # a prefix, not a parent
    wrong = scored("trustee_details[0].email_address", Status.WRONG)
    assert review_quality([wrong], ["trustee_details[0]"])["silent_errors"] == 0


def test_a_model_is_priced_at_its_own_list_price_unless_the_profile_says_otherwise() -> None:
    assert prices_for("claude-sonnet-5-5") == Prices(2.0, 10.0)
    assert prices_for("anthropic/claude-haiku-5-5") == Prices(0.10, 0.50)  # LiteLLM's name
    assert prices_for("claude-opus-5-5", 0, 0) == Prices(0, 0)  # an explicit price wins
    assert prices_for("gemini/gemini-3-pro") == Prices(None, None)  # unpriced, not Opus's price


def test_switching_the_model_switches_the_price(settings: Settings) -> None:
    settings.vlm.model = "claude-sonnet-5-5"
    assert ExtractionPipeline(settings)._prices() == Prices(2.0, 10.0)
    settings.vlm.model = "claude-haiku-5-5"
    assert ExtractionPipeline(settings)._prices() == Prices(0.10, 0.50)


def test_only_blocking_issues_make_a_document_need_a_person() -> None:
    """Advisory issues (names swapped as written, the form's own advisory codes) are noted but
    do not stop a document; every other warning or error does. Fields stay flagged either way."""
    state = _state()
    state.issues = [
        Issue(Severity.WARNING, IssueCode.NAME_ORDER_SUSPECTED, "swapped?", "a.x"),
        Issue(Severity.WARNING, BareTrustCode.BENEFICIARY_ADULT, "an adult", "a.y"),
    ]
    review = run_metrics(state, 1.0)["review"]  # type: ignore[arg-type]
    assert review["needs_person"] is False and review["fields_flagged"] == 2
    state.issues.append(Issue(Severity.WARNING, BareTrustCode.NINO_PREFIX_NOT_ISSUED, "", "a.w"))
    assert run_metrics(state, 1.0)["review"]["needs_person"] is True  # type: ignore[arg-type]


def test_flag_precision_is_zero_for_false_alarms_and_none_without_flags() -> None:
    right = [
        FieldResult("a", "x", "x", Status.CORRECT, 1.0, False),
        FieldResult("b", "y", "y", Status.CORRECT, 1.0, False),
    ]
    assert review_quality(right, ["a"])["flag_precision"] == 0.0  # a flag, and no error
    assert review_quality(right, [])["flag_precision"] is None  # nothing flagged


def test_every_saved_run_names_the_not_flagged_share_as_the_code_reads_it() -> None:
    # Runs saved before the rename were rewritten; nothing reads the old key any more.
    root = Path(__file__).resolve().parents[2]
    old = [
        str(p.relative_to(root))
        for folder in ("evals", "output")
        if (root / folder).is_dir()
        for p in (root / folder).rglob("*.json")
        if '"straight_through_rate"' in p.read_text(encoding="utf-8")
    ]
    assert old == []


def test_a_response_another_model_gave_is_priced_at_that_models_prices() -> None:
    """A refusal fallback answers with another model: its tokens are that model's to price."""
    from agentic_extractor.agents.model_io import record_usage
    from agentic_extractor.vlm import VlmResponse
    from tests.conftest import make_state

    state = make_state({})
    opus = prices_for("claude-opus-5-5")
    tokens = {"input_tokens": 1_000_000, "output_tokens": 0}
    record_usage(state, "reviewer", VlmResponse({}, "claude-opus-5-5", tokens), opus)
    record_usage(state, "reviewer", VlmResponse({}, "claude-sonnet-5-5", tokens), opus)
    record_usage(state, "reviewer", VlmResponse({}, "handoff:claude-opus-5-5", tokens), opus)
    assert set(state.usage) == {"reviewer", "reviewer (claude-sonnet-5-5)"}
    assert state.usage["reviewer"]["requests"] == 2
    fallback = state.usage["reviewer (claude-sonnet-5-5)"]
    assert (fallback["model"], fallback["price_input_per_mtok"]) == ("claude-sonnet-5-5", 2.0)
