"""End-to-end pipeline runs on the provided PDFs."""

from __future__ import annotations

import json
import threading
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor import ExtractionPipeline, load_settings
from agentic_extractor.agents.base import Agent
from agentic_extractor.config import Settings
from agentic_extractor.core.records import IssueCode
from agentic_extractor.core.schema import validate_document
from agentic_extractor.core.state import RunStopped
from agentic_extractor.errors import VlmConfigError
from agentic_extractor.evaluation import Suite, compare_documents, field_kinds, run_suite
from agentic_extractor.vlm import VlmError, VlmRequest


def test_digital_pdf_matches_golden_exactly(
    settings: Settings, small_pdf: Any, small_golden: Any
) -> None:
    result = ExtractionPipeline(settings).run(small_pdf)
    assert result.document == small_golden
    assert validate_document(result.document, result.state.form.schema) == []
    codes = {i["code"] for i in result.issues}
    assert "NAME_ORDER_SUSPECTED" in codes  # trustee wrote forename in the surname box


def test_report_has_provenance_and_trace(settings: Settings, small_pdf: Any) -> None:
    report = ExtractionPipeline(settings).run(small_pdf).report()
    assert report["strategy"] == "rules"
    senders = [m["sender"] for m in report["agent_trace"]]
    assert senders[:3] == ["orchestrator", "ocr", "layout"]
    assert {"rules_extractor", "normalizer", "validation", "synthesizer"} <= set(senders)
    field = next(f for f in report["fields"] if f["path"] == "donor_details.surname")
    assert field["page"] == 1 and field["bbox"] and field["source"] == "rules_extractor"


def test_hybrid_review_loop_uses_vlm_only_for_flagged_fields(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    # Text-layer values have confidence 1.0; only the pixel-read tick box (0.97) falls under
    # this threshold, so exactly one field is "doubtful" and goes to the reviewer.
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99
    seen: list[str] = []

    def responder(request: VlmRequest) -> dict[str, Any]:
        paths = request.schema["properties"]["reviews"]["items"]["properties"]["path"]["enum"]
        seen.extend(paths)
        return {
            "reviews": [
                {
                    "path": "donor_details.deceased",
                    "value": "true",
                    "confidence": 0.9,
                    "reason": "a faint tick is visible",
                },
            ]
        }

    fake = fake_vlm_factory(responder)
    result = ExtractionPipeline(settings, vlm_client=fake).run(small_pdf)
    assert seen == ["donor_details.deceased"]  # only flagged fields are sent
    assert len(fake.requests) == 1  # one batched request with one crop per field
    assert all(img.png.startswith(b"\x89PNG") for img in fake.requests[0].images)
    assert result.document["donor_details"]["deceased"] is True  # "true" normalised to bool
    cand = result.state.candidates["donor_details.deceased"]
    assert cand.source.startswith("vlm_reviewer") and "review changed" in cand.notes[-1]
    assert result.state.usage["vlm_reviewer"]["requests"] == 1


def test_vlm_strategy_fans_out_one_request_per_section(
    settings: Settings, small_pdf: Any, small_golden: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "vlm"

    def responder(request: VlmRequest) -> dict[str, Any]:
        key = request.schema["required"][0]
        return {key: small_golden.get(key)}

    fake = fake_vlm_factory(responder)
    result = ExtractionPipeline(settings, vlm_client=fake).run(small_pdf)
    keys = sorted(r.schema["required"][0] for r in fake.requests)
    assert keys == ["donor_details", "trustee_details"]  # only sections present in the PDF
    kinds = field_kinds(result.state.template)
    assert compare_documents(small_golden, result.document, kinds=kinds).f1 == 1.0
    # Provenance: each value says which model read it from which pages.
    surname = result.state.candidates["donor_details.surname"]
    assert f"read by {fake.model} from page 1" in surname.notes
    [told] = [m for m in result.state.messages if m.kind == "candidates_proposed"]
    assert told.payload["pages"] == {"donor_details": [1], "trustee_details": [1]}


def test_a_page_reading_answer_gives_its_sections_values_its_confidence(
    settings: Settings, small_pdf: Any, small_golden: Any, fake_vlm_factory: Any
) -> None:
    """One confidence per section, capped below certain; an answer without one (as the kept
    stand-in answers are) keeps the fixed default."""
    settings.pipeline.strategy = "vlm"
    given = {"donor_details": 0.6, "trustee_details": None}

    def responder(request: VlmRequest) -> dict[str, Any]:
        key = request.schema["required"][0]
        assert request.schema["required"] == [key, "confidence"]
        answer = {key: small_golden.get(key)}
        return answer if given[key] is None else {**answer, "confidence": given[key]}

    result = ExtractionPipeline(settings, vlm_client=fake_vlm_factory(responder)).run(small_pdf)
    assert result.state.candidates["donor_details.surname"].confidence == 0.6
    assert result.state.candidates["trustee_details[0].surname"].confidence == 0.9
    given["donor_details"] = 1.0
    result = ExtractionPipeline(settings, vlm_client=fake_vlm_factory(responder)).run(small_pdf)
    assert result.state.candidates["donor_details.surname"].confidence == 0.95


def test_auto_strategy_falls_back_to_rules_without_credentials(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr("pathlib.Path.home", lambda: tmp_path)
    settings = load_settings(overrides={"pipeline": {"strategy": "auto"}}, environ={})
    assert ExtractionPipeline(settings).resolve_strategy() == "rules"


def test_missing_file_raises(settings: Settings, tmp_path: Any) -> None:
    with pytest.raises(FileNotFoundError):
        ExtractionPipeline(settings).run(tmp_path / "nope.pdf")


@pytest.mark.slow
def test_scanned_pdf_meets_rules_quality_gate(
    full_pdf: Any, full_golden: Any, tmp_path: Path
) -> None:
    """Real OCR (RapidOCR, every page, no kept results, an empty cache), and a check that this
    platform reads the scan as evals/ocr says: the gates and the replay keys use those."""
    cache = tmp_path / "ocr"
    settings = load_settings(
        overrides={
            "pipeline": {"strategy": "rules"},
            "ocr": {"cache_dir": str(cache), "kept_results": []},
        },
        environ={},
    )
    result = ExtractionPipeline(settings).run(full_pdf)
    kept = Path(__file__).resolve().parents[2] / "evals" / "ocr"
    fresh = sorted(cache.glob("*.json"))
    assert len(fresh) == 8, [p.name for p in fresh]  # every page OCR'd here, none read
    for entry in fresh:
        mine = [line["text"] for line in json.loads(entry.read_text(encoding="utf-8"))]
        assert (kept / entry.name).exists(), f"evals/ocr has no {entry.name}: run make keep-ocr"
        theirs = [line["text"] for line in json.loads((kept / entry.name).read_text("utf-8"))]
        drift = [(a, b) for a, b in zip(theirs, mine, strict=False) if a != b]
        assert mine == theirs, (
            f"OCR on this platform reads {entry.name} differently from evals/ocr (first: "
            f"{drift[:3] or (len(theirs), len(mine))}). The gates, output/ and the hand-off "
            "replay keys use the kept results, so they still hold; this run's own figures differ."
        )
    score = compare_documents(
        full_golden, result.document, kinds=field_kinds(result.state.template)
    )
    assert score.f1 >= 0.80, score.metrics()
    # The tricky, pixel-level answers must be right.
    doc = result.document
    assert doc["donor_details"]["title"] == "Mr"
    assert doc["trustee_details"][0]["title"] == "Miss"
    assert doc["beneficiary_details"]["title"] == "Ms"
    assert doc["donor_details"]["deceased"] is False
    assert doc["trustee_details"][0]["existing_aj_bell_account"] is True
    assert doc["data_privacy_statement"]["communication_preference_consent"] is False
    assert "signature" not in doc["data_privacy_statement"]["trustee_signatures"][0]


def _review(value: str, confidence: float) -> Any:
    def responder(request: VlmRequest) -> dict[str, Any]:
        paths = request.schema["properties"]["reviews"]["items"]["properties"]["path"]["enum"]
        return {
            "reviews": [
                {"path": p, "value": value, "confidence": confidence, "reason": "seen"}
                for p in paths
            ]
        }

    return responder


def test_review_cascade_escalates_only_doubtful_answers(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    """A cheap reviewer passes its unsure answers to the escalation agent, whose answer stands
    and is priced at the stronger model's rates."""
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99  # one flagged field: the tick box
    settings.vlm.escalate_model = "strong-vlm"
    settings.vlm.escalate_below = 0.8
    settings.vlm.price_input_per_mtok = settings.vlm.price_output_per_mtok = 1.0
    settings.vlm.escalate_price_input_per_mtok = settings.vlm.escalate_price_output_per_mtok = 10.0
    cheap = fake_vlm_factory(_review("false", 0.5))  # unsure, and wrong
    strong = fake_vlm_factory(_review("true", 0.95))
    strong.model = "strong-vlm"
    result = ExtractionPipeline(settings, vlm_client=cheap, escalation_client=strong).run(small_pdf)
    assert len(cheap.requests) == 1 and len(strong.requests) == 1
    assert len(strong.requests[0].images) == 1  # only the doubtful crop goes up
    assert result.document["donor_details"]["deceased"] is True
    cand = result.state.candidates["donor_details.deceased"]
    assert cand.source == "vlm_escalation:strong-vlm"
    trace = [(m.sender, m.recipient, m.kind) for m in result.state.messages]
    assert ("vlm_reviewer", "vlm_escalation", "escalate") in trace
    usd = result.report()["metrics"]["cost"]["usd"]
    assert usd == round((100 + 20) * 1.0 / 1e6 + (100 + 20) * 10.0 / 1e6, 4)


def test_review_cascade_skips_confident_answers_and_survives_failure(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99
    settings.vlm.escalate_model = "strong-vlm"
    settings.vlm.escalate_below = 0.8

    confident = fake_vlm_factory(_review("true", 0.9))
    unused = fake_vlm_factory(_review("false", 0.99))
    ExtractionPipeline(settings, vlm_client=confident, escalation_client=unused).run(small_pdf)
    assert unused.requests == []  # nothing below 0.8, so no second opinion

    def broken(request: VlmRequest) -> dict[str, Any]:
        raise VlmError("escalation model unavailable")

    unsure = fake_vlm_factory(_review("true", 0.5))
    result = ExtractionPipeline(
        settings, vlm_client=unsure, escalation_client=fake_vlm_factory(broken)
    ).run(small_pdf)
    assert result.document["donor_details"]["deceased"] is True  # the reviewer's answer stands
    assert "VLM_ESCALATION_FAILED" in {i["code"] for i in result.issues}


def test_a_failing_reviewer_leaves_the_flagged_fields_for_a_person(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    """Every round's request fails: the offline values stand and stay flagged."""
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99  # one flagged field: the tick box
    settings.ocr.cross_check = True

    def down(request: VlmRequest) -> dict[str, Any]:
        raise VlmError("model unavailable")

    reviewer = fake_vlm_factory(down)
    result = ExtractionPipeline(settings, vlm_client=reviewer).run(small_pdf)
    rounds = settings.pipeline.max_review_rounds
    assert len(reviewer.requests) == rounds  # asked again each round
    assert not result.state.review.has_answers()
    flagged = {i["path"] for i in result.issues if i["code"] == "NOT_REVIEWED"}
    assert "donor_details.deceased" in flagged


def test_a_reviewed_field_ends_the_run_unflagged(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    """After a full review round, nothing about a field the model answered is left to check."""
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99  # one flagged field: the tick box
    settings.ocr.cross_check = True
    result = ExtractionPipeline(settings, vlm_client=fake_vlm_factory(_review("true", 0.99))).run(
        small_pdf
    )
    assert result.state.review.answered("donor_details.deceased")
    assert not [i for i in result.issues if i["path"] == "donor_details.deceased"]
    cand = result.state.candidates["donor_details.deceased"]
    assert cand.value is True and "(vlm_reviewer)" in cand.notes[-1]


def test_each_strategy_plans_its_agents(settings: Settings, fake_vlm_factory: Any) -> None:
    settings.ocr.cross_check = True
    settings.vlm.escalate_model = "strong"
    fake = fake_vlm_factory(lambda r: {})
    pipeline = ExtractionPipeline(settings, vlm_client=fake, escalation_client=fake)

    def names(agents: Iterable[Agent]) -> list[str]:
        return [a.name for a in agents]

    rules = pipeline.plan("rules")
    assert names(rules.steps) == [
        "ocr", "layout", "rules_extractor", "normalizer", "reconciler", "ocr_cross_check",
        "validation",
    ]  # fmt: skip
    assert rules.review == []
    hybrid = pipeline.plan("hybrid")
    assert names(hybrid.steps) == names(rules.steps)
    assert names(hybrid.review) == ["vlm_reviewer", "vlm_escalation"]
    assert names(hybrid.recheck) == ["normalizer", "reconciler", "validation"]
    vlm = pipeline.plan("vlm")
    assert names(vlm.steps) == ["ocr", "layout", "vlm_extractor", "normalizer", "validation"]


def test_each_message_goes_to_the_agent_that_acts_next(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99  # one flagged field: the tick box
    settings.ocr.cross_check = True
    settings.vlm.escalate_model = "strong"
    unsure = fake_vlm_factory(_review("true", 0.5))
    result = ExtractionPipeline(settings, vlm_client=unsure, escalation_client=unsure).run(
        small_pdf
    )
    sent = [(m.sender, m.recipient) for m in result.state.messages if m.sender != "orchestrator"]
    first_pass = sent[: sent.index(("validation", "vlm_reviewer")) + 1]
    assert first_pass == [
        ("ocr", "layout"),
        ("layout", "rules_extractor"),
        ("rules_extractor", "normalizer"),
        ("normalizer", "reconciler"),
        ("reconciler", "ocr_cross_check"),
        ("ocr_cross_check", "validation"),
        ("validation", "vlm_reviewer"),
    ]
    review_round = sent[len(first_pass) :]
    assert ("vlm_escalation", "normalizer") in review_round
    assert ("reconciler", "validation") in review_round  # no cross-check in a review round
    # After the last round the checks hand over to the synthesiser, not to another round.
    assert [r for s, r in sent if s == "validation"][-1] == "synthesizer"


def test_a_cascade_stops_reviewing_when_nothing_is_left(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99  # one flagged field: the tick box
    settings.pipeline.max_review_rounds = 3
    settings.vlm.escalate_model = "strong"
    sure = fake_vlm_factory(_review("true", 0.99))  # nothing below escalate_below
    result = ExtractionPipeline(settings, vlm_client=sure, escalation_client=sure).run(small_pdf)
    rounds = [m for m in result.state.messages if m.kind == "review_round"]
    assert len(rounds) == 1 and len(sure.requests) == 1


def test_a_stopped_run_makes_no_further_model_calls(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Stopping (a cancelled job) ends the run before its next agent: here, before review."""
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99  # one field would go to review
    stop = threading.Event()
    fake = fake_vlm_factory(lambda request: {"reviews": []})
    pipeline = ExtractionPipeline(settings, vlm_client=fake)
    validate = pipeline.plan("hybrid").steps[-1]
    real = type(validate).__call__

    def stop_after_validation(agent: Any, state: Any) -> None:
        real(agent, state)
        stop.set()  # as if the user cancelled while the checks ran

    monkeypatch.setattr(type(validate), "__call__", stop_after_validation)
    with pytest.raises(RunStopped):
        pipeline.run(small_pdf, stop=stop)
    assert fake.requests == []


def test_a_stopped_eval_ends_before_its_next_case(settings: Settings) -> None:
    stop = threading.Event()
    stop.set()
    suite = Suite.load(Path(__file__).resolve().parents[2] / "evals" / "suite.yaml")
    with pytest.raises(RunStopped):
        run_suite(suite, settings, stop=stop)


def test_auto_falls_back_to_the_rules_result_when_the_model_refuses_the_credentials(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    """A stale key: under ``auto`` the run ends as a rules run with a warning, not a crash."""
    settings.pipeline.review_confidence_threshold = 0.99  # something to review
    offline = ExtractionPipeline(settings).run(small_pdf)

    def refused(request: VlmRequest) -> dict[str, Any]:
        raise VlmConfigError("401 invalid x-api-key")

    settings.pipeline.strategy = "auto"
    result = ExtractionPipeline(settings, vlm_client=fake_vlm_factory(refused)).run(small_pdf)
    assert result.state.strategy == "rules" and result.document == offline.document
    [warning] = [i for i in result.state.issues if i.agent == "orchestrator"]
    assert (
        warning.code == IssueCode.VLM_REVIEW_FAILED and "401 invalid x-api-key" in warning.message
    )
    assert [i.to_dict() for i in result.state.issues if i.agent != "orchestrator"] == offline.issues

    settings.pipeline.strategy = "hybrid"  # asked for by name: the error stops the run
    with pytest.raises(VlmConfigError):
        ExtractionPipeline(settings, vlm_client=fake_vlm_factory(refused)).run(small_pdf)


def test_a_round_is_addressed_to_the_review_agent_that_has_work() -> None:
    from agentic_extractor.agents.base import ReviewAgent
    from agentic_extractor.pipeline import Plan, _first_with_work
    from tests.conftest import make_state

    class Stub(ReviewAgent):
        def __init__(self, name: str, work: bool) -> None:
            super().__init__()
            self.name, self.work = name, work

        def run(self, state: Any) -> None: ...

        def has_work(self, state: Any) -> bool:
            return self.work

        def close(self, state: Any) -> None: ...

    state = make_state()
    escalation_only = Plan(steps=[], review=[Stub("reviewer", False), Stub("escalation", True)])
    assert _first_with_work(state, escalation_only) == "escalation"
    both = Plan(steps=[], review=[Stub("reviewer", True), Stub("escalation", True)])
    assert _first_with_work(state, both) == "reviewer"


def test_a_section_request_that_fails_is_reported_and_the_others_still_count(
    settings: Settings, small_pdf: Any, small_golden: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "vlm"

    def trustees_fail(request: VlmRequest) -> dict[str, Any]:
        key = request.schema["required"][0]
        if key == "trustee_details":
            raise VlmError("rate limited")
        return {key: small_golden.get(key)}

    result = ExtractionPipeline(settings, vlm_client=fake_vlm_factory(trustees_fail)).run(small_pdf)
    [failed] = [i for i in result.state.issues if i.code == IssueCode.VLM_FAILED]
    assert failed.path == "trustee_details" and "rate limited" in failed.message
    assert result.document["donor_details"]["surname"] == "Doe"  # the other section still read
    assert not any(p.startswith("trustee_details") for p in result.state.candidates)


def test_an_eval_of_an_auto_run_that_fell_back_is_gated_as_what_ran(
    settings: Settings, fake_vlm_factory: Any
) -> None:
    """Planned as hybrid, run as rules: gated as rules, and failed with the reason."""

    def refused(request: VlmRequest) -> dict[str, Any]:
        raise VlmConfigError("401 invalid x-api-key")

    settings.pipeline.strategy = "auto"
    settings.pipeline.review_confidence_threshold = 0.99  # something to review
    suite = Suite.load(Path(__file__).resolve().parents[2] / "evals" / "smoke.yaml")
    result = run_suite(
        suite,
        settings,
        pipeline_factory=lambda s: ExtractionPipeline(s, vlm_client=fake_vlm_factory(refused)),
    )
    [case] = result.cases
    assert result.strategy == "hybrid" and case.strategy == "rules" and case.gate == "rules"
    assert not case.passed and any("fell back to rules" in f for f in case.failures)


def test_running_no_agents_is_no_error() -> None:
    from agentic_extractor.pipeline import _run_in_order
    from tests.conftest import make_state

    state = make_state()
    assert _run_in_order(state, []) == len(state.messages)


@pytest.mark.parametrize(
    "pdf",
    [
        "DataExtraction.pdf",
        "DataExtractionSmallForTest.pdf",
        "heldout/heldout-patel.pdf",
        "heldout/heldout-okafor.pdf",
        "heldout/heldout-murphy.pdf",
    ],
)
@pytest.mark.parametrize("cross_check", [False, True])
def test_every_bundled_extraction_passes_both_contract_layers(
    settings: Settings, pdf: str, cross_check: bool
) -> None:
    """Whatever was read, the output passes the JSON Schema and the form's typed model (the
    OCR results are the ones kept in evals/ocr, so this runs no OCR)."""
    from agentic_extractor.core.schema import validation_report

    settings.ocr.cross_check = cross_check
    result = ExtractionPipeline(settings).run(Path(__file__).resolve().parents[2] / "data" / pdf)
    report = validation_report(result.document, result.state.form)
    assert report["valid"], report["errors"]


def test_a_refused_key_stops_the_sections_not_yet_sent(settings: Settings, small_pdf: Any) -> None:
    """A setup mistake fails every request alike: after the first, no other section is sent
    (each would be billed), and the run stops with that one error."""
    from agentic_extractor.vlm import VlmResponse
    from tests.conftest import FakeVlm

    sent: list[str] = []

    class Refusing(FakeVlm):
        def complete_json(self, request: VlmRequest) -> VlmResponse:
            sent.append(request.schema_name)
            raise VlmConfigError("anthropic call failed: 401 invalid x-api-key")

    settings.pipeline.strategy = "vlm"
    settings.vlm.max_concurrency = 1  # the small form has two sections: one is sent, one waits
    with pytest.raises(VlmConfigError, match="401"):
        ExtractionPipeline(settings, vlm_client=Refusing(lambda r: {})).run(small_pdf)
    assert len(sent) == 1


@pytest.mark.parametrize("confidence", [None, 0.93])
def test_a_section_read_without_a_confidence_leaves_its_values_for_a_person(
    settings: Settings, small_pdf: Any, small_golden: Any, confidence: float | None
) -> None:
    """The default confidence is the review threshold itself, so a reading that says nothing
    of how sure it is would otherwise pass unflagged."""
    from agentic_extractor.agents.review.reader import FOR_A_PERSON
    from agentic_extractor.metrics import flagged_paths
    from tests.conftest import FakeVlm

    def responder(request: VlmRequest) -> dict[str, Any]:
        key = request.schema["required"][0]
        answer: dict[str, Any] = {key: small_golden.get(key)}
        if confidence is not None:
            answer["confidence"] = confidence
        return answer

    settings.pipeline.strategy = "vlm"
    result = ExtractionPipeline(settings, vlm_client=FakeVlm(responder)).run(small_pdf)
    missing = {i.path for i in result.state.issues if i.code == IssueCode.CONFIDENCE_MISSING}
    if confidence is not None:
        assert missing == set()
        return
    read = {p for p, c in result.state.candidates.items() if c.source.startswith("vlm_extractor")}
    assert missing and missing <= read
    assert missing <= set(flagged_paths(result.state))  # each one for a person to check
    assert all(
        not i.reviewable for i in result.state.issues if i.code == IssueCode.CONFIDENCE_MISSING
    )
    assert IssueCode.CONFIDENCE_MISSING in FOR_A_PERSON  # never part of a model's question
