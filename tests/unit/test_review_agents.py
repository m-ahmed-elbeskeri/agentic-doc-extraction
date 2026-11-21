"""The review agents on hand-built blackboards: applying answers, rounds, the cascade."""

from __future__ import annotations

from typing import Any

from agentic_extractor.agents import VlmEscalationAgent, VlmReviewAgent
from agentic_extractor.agents.review import ReviewAnswer
from agentic_extractor.config import Settings
from agentic_extractor.core.records import BBox, Issue, IssueCode, Severity
from agentic_extractor.vlm import VlmError, VlmRequest
from tests.conftest import FakeVlm, issue_codes, make_state

BOX = BBox(0.2, 0.2, 0.6, 0.3)


def answer(path: str, value: Any, confidence: float, reason: str = "read") -> dict[str, Any]:
    return {"path": path, "value": value, "confidence": confidence, "reason": reason}


def ra(path: str, value: Any, confidence: float, reason: str = "read") -> ReviewAnswer:
    parsed = ReviewAnswer.parse(answer(path, value, confidence, reason))
    assert parsed is not None
    return parsed


# ------------------------------------------------------------------ reviewer: apply()
def _reviewed(override_at: float, *, other_issue: bool = False) -> tuple[Any, int]:
    settings = Settings()
    settings.pipeline.review_override_confidence = override_at
    state = make_state({"donor_details.surname": ("Doe", "name")}, conf=0.6, settings=settings)
    if other_issue:
        state.issues.append(
            Issue(Severity.ERROR, IssueCode.INVALID_FORMAT, "bad", "donor_details.surname")
        )
    reviewer = VlmReviewAgent(FakeVlm(lambda r: {}))
    changed = reviewer.reader.apply(state, ra("donor_details.surname", "Roe", 0.7), "m")
    return state, changed


def test_review_replaces_a_value_when_no_override_gate_is_set() -> None:
    state, changed = _reviewed(0.0)
    cand = state.candidates["donor_details.surname"]
    assert changed == 1 and cand.value == "Roe" and cand.raw == "Roe"  # as the model read it
    assert "review changed 'Doe' -> 'Roe'" in cand.notes[-1]
    assert cand.source == "vlm_reviewer:m" and state.review.before == {
        "donor_details.surname": "Doe"
    }


def test_review_override_gate_keeps_a_value_that_passed_every_check() -> None:
    state, changed = _reviewed(0.9)
    assert changed == 0 and state.candidates["donor_details.surname"].value == "Doe"
    assert issue_codes(state)["REVIEW_DISAGREES"] == {"donor_details.surname"}


def test_review_override_gate_does_not_protect_a_value_with_a_real_problem() -> None:
    state, changed = _reviewed(0.9, other_issue=True)
    assert changed == 1 and state.candidates["donor_details.surname"].value == "Roe"


def test_review_confirming_the_value_raises_confidence_only() -> None:
    state = make_state({"donor_details.surname": ("Doe", "name")}, conf=0.6)
    reviewer = VlmReviewAgent(FakeVlm(lambda r: {}))
    assert reviewer.reader.apply(state, ra("donor_details.surname", "Doe", 0.99), "m") == 0
    cand = state.candidates["donor_details.surname"]
    assert cand.confidence == 0.95 and "confirmed by vlm_reviewer" in cand.notes[-1]


# ------------------------------------------------------------------ reviewer: run()
def _review_state(paths: list[str]) -> Any:
    state = make_state(
        dict.fromkeys(paths, ("Doe", "name")), conf=0.5, pages=1, boxes=dict.fromkeys(paths, BOX)
    )
    state.review.requeue(list(paths))
    return state


def _confirm_all(request: VlmRequest) -> dict[str, Any]:
    """A reviewer that answers every field it is sent, confirming the value."""
    paths = request.schema["properties"]["reviews"]["items"]["properties"]["path"]["enum"]
    return {"reviews": [answer(p, "Doe", 0.99) for p in paths]}


def test_a_round_reviews_every_field_in_requests_of_at_most_twenty() -> None:
    paths = [f"trustee_details[{i}].surname" for i in range(23)]
    state = _review_state(paths)
    fake = FakeVlm(_confirm_all)
    VlmReviewAgent(fake)(state)
    sent = [
        r.schema["properties"]["reviews"]["items"]["properties"]["path"]["enum"]
        for r in fake.requests
    ]
    assert sent == [paths[:20], paths[20:]] and all(state.review.answered(p) for p in paths)


def test_fields_the_model_never_answers_go_to_a_person() -> None:
    paths = [f"trustee_details[{i}].surname" for i in range(3)]
    state = _review_state(paths)

    def skips_one(request: VlmRequest) -> dict[str, Any]:
        return {"reviews": [answer(p, "Doe", 0.99) for p in paths[:2]]}

    reviewer = VlmReviewAgent(FakeVlm(skips_one))
    reviewer(state)
    state.settings.pipeline.max_review_rounds = 1
    reviewer.close(state)
    assert issue_codes(state)["NOT_REVIEWED"] == {paths[2]}


def test_a_failed_review_leaves_every_field_in_doubt() -> None:
    paths = ["donor_details.surname", "donor_details.first_name"]
    state = _review_state(paths)

    def fail(request: VlmRequest) -> dict[str, Any]:
        raise VlmError("rate limited")

    reviewer = VlmReviewAgent(FakeVlm(fail))
    reviewer(state)
    assert not any(state.review.answered(p) for p in paths)
    state.settings.pipeline.max_review_rounds = 1
    reviewer.close(state)
    codes = issue_codes(state)
    assert codes["NOT_REVIEWED"] == set(paths) and "VLM_REVIEW_FAILED" in codes


def test_a_field_the_model_skipped_is_not_counted_as_reviewed() -> None:
    paths = ["donor_details.surname", "donor_details.first_name"]
    state = _review_state(paths)
    VlmReviewAgent(FakeVlm(lambda r: {"reviews": [answer(paths[0], "Doe", 0.99)]}))(state)
    assert state.review.answered(paths[0]) and not state.review.answered(paths[1])


def test_a_field_with_no_place_on_the_page_goes_to_a_person_without_a_request() -> None:
    state = make_state({"donor_details.surname": ("Doe", "name")}, conf=0.5, pages=1)
    state.review.requeue(["donor_details.surname"])
    fake = FakeVlm(_confirm_all)
    reviewer = VlmReviewAgent(fake)
    reviewer(state)
    state.settings.pipeline.max_review_rounds = 2
    reviewer.close(state)
    assert fake.requests == []
    assert "no location on the page" in next(i.message for i in state.issues)


def test_a_review_change_keeps_the_fields_history() -> None:
    state = make_state({"donor_details.surname": ("Dee", "name")}, conf=0.5)
    cand = state.candidates["donor_details.surname"]
    cand.notes.append("ocr repair: 0 -> o")
    cand.repairs = 1
    VlmReviewAgent(FakeVlm(lambda r: {})).reader.apply(state, ra(cand.path, "Doe", 0.97), "m")
    changed = state.candidates["donor_details.surname"]
    assert changed.value == "Doe" and changed.repairs == 1
    assert changed.notes[0] == "ocr repair: 0 -> o" and "review changed" in changed.notes[-1]


def test_review_failure_is_a_warning_not_a_crash() -> None:
    def fail(request: VlmRequest) -> dict[str, Any]:
        raise VlmError("offline")

    state = _review_state(["donor_details.surname"])
    VlmReviewAgent(FakeVlm(fail))(state)
    assert "VLM_REVIEW_FAILED" in issue_codes(state)
    assert state.candidates["donor_details.surname"].value == "Doe"


def test_reviewer_hands_unsure_answers_to_the_cascade() -> None:
    settings = Settings()
    state = make_state(
        {"donor_details.surname": ("Doe", "name"), "donor_details.forenames": ("Jon", "name")},
        conf=0.5,
        settings=settings,
        pages=1,
        boxes={"donor_details.surname": BOX, "donor_details.forenames": BOX},
    )
    state.review.requeue(["donor_details.surname", "donor_details.forenames"])
    reviews = [
        answer("donor_details.surname", "Doe", 0.99),
        answer("donor_details.forenames", "John", 0.6),
    ]
    VlmReviewAgent(FakeVlm(lambda r: {"reviews": reviews}), escalate_below=0.9)(state)
    assert state.review.escalation == ("donor_details.forenames",)


# ------------------------------------------------------------------ escalation agent
def test_escalation_sees_the_pre_review_value_and_has_the_last_word() -> None:
    state = make_state(
        {"donor_details.forenames": ("Jhon", "name")},
        conf=0.6,
        pages=1,
        boxes={"donor_details.forenames": BOX},
    )
    state.review.record("donor_details.forenames", 0.5, "Jon")  # what the reviewer was shown
    state.review.escalate(["donor_details.forenames", "donor_details.forenames"])
    fake = FakeVlm(lambda r: {"reviews": [answer("donor_details.forenames", "John", 0.97)]})
    VlmEscalationAgent(fake)(state)
    assert len(fake.requests) == 1 and "current value: 'Jon'" in fake.requests[0].prompt
    cand = state.candidates["donor_details.forenames"]
    assert cand.value == "John" and cand.source == "vlm_escalation:fake-vlm-1"
    assert state.review.escalation == ()  # consumed, duplicates included
    assert state.usage["vlm_escalation"]["requests"] == 1


def test_escalation_with_nothing_queued_sends_nothing() -> None:
    fake = FakeVlm(lambda r: {"reviews": []})
    VlmEscalationAgent(fake)(make_state(pages=1))
    assert fake.requests == []


def test_escalation_failure_leaves_the_reviewers_answer() -> None:
    def fail(request: VlmRequest) -> dict[str, Any]:
        raise VlmError("down")

    state = make_state(
        {"donor_details.forenames": ("John", "name")},
        pages=1,
        boxes={"donor_details.forenames": BOX},
    )
    state.review.escalate(["donor_details.forenames"])
    VlmEscalationAgent(FakeVlm(fail))(state)
    assert state.candidates["donor_details.forenames"].value == "John"
    assert "VLM_ESCALATION_FAILED" in issue_codes(state)
