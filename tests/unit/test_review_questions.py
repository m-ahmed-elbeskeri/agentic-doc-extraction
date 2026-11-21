"""What a review request asks: which fields are shown their reading, and which are asked blind."""

from __future__ import annotations

from typing import Any

from agentic_extractor.agents import VlmEscalationAgent, VlmReviewAgent
from agentic_extractor.core.records import BBox, Issue, IssueCode, Kind, Severity
from agentic_extractor.core.state import DocumentState
from tests.conftest import FakeVlm, make_state

BOX = BBox(0.2, 0.2, 0.6, 0.3)
ADDRESS = "beneficiary_details.permanent_residential_address"
SURNAME = "donor_details.surname"


def _flag(state: DocumentState, code: IssueCode, path: str) -> None:
    state.issues.append(Issue(Severity.WARNING, code, f"{code} note", path, "test", True))


def _state() -> DocumentState:
    values: dict[str, tuple[Any, Kind]] = {
        ADDRESS: ("678 Bxidge Street", "address"),
        SURNAME: ("Doe", "name"),
    }
    state = make_state(values, pages=1, boxes={ADDRESS: BOX, SURNAME: BOX})
    _flag(state, IssueCode.OCR_DISAGREES, ADDRESS)  # read confidently; the second read differs
    _flag(state, IssueCode.LOW_CONFIDENCE, SURNAME)
    return state


def test_a_field_doubted_only_by_the_cross_check_is_asked_blind() -> None:
    """Shown a confident reading, a model tends to confirm it; asked without it, a reading that
    agrees with the first is independent evidence."""
    state = _state()
    request, shown = VlmReviewAgent(FakeVlm(lambda r: {})).reader.build_request(
        [ADDRESS, SURNAME],
        state,
    )
    lines = {
        path: next(ln for ln in request.prompt.splitlines() if f"`{path}`" in ln) for path in shown
    }
    assert "Bxidge" not in request.prompt and "not shown" in lines[ADDRESS]
    assert "'Doe'" in lines[SURNAME] and "LOW_CONFIDENCE" in lines[SURNAME]
    assert request.replay[2] == ((ADDRESS, 1, "blind"), (SURNAME, 1, "'Doe'", ("LOW_CONFIDENCE",)))


def test_a_field_with_another_doubt_too_is_shown_its_reading() -> None:
    state = _state()
    _flag(state, IssueCode.INVALID_FORMAT, ADDRESS)  # a doubt about what is written
    request, _ = VlmEscalationAgent(FakeVlm(lambda r: {})).reader.build_request(
        [ADDRESS],
        state,
    )
    assert "'678 Bxidge Street'" in request.prompt and request.replay[0] == "escalation"
    codes = ("OCR_DISAGREES", "INVALID_FORMAT")
    assert request.replay[2] == ((ADDRESS, 1, "'678 Bxidge Street'", codes),)


def test_no_other_reading_reaches_the_model() -> None:
    """Issue messages may quote another reading (the cross-check's second read, a name before
    its repair): the report keeps them, but a model is shown each flag's code and meaning only,
    so it cannot be led to answer with the other reading."""
    from agentic_extractor.agents import ReconciliationAgent

    values: dict[str, tuple[Any, Kind]] = {
        "trustee_details[0].surname": ("Tane", "name"),
        "data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name"),
        "nominated_bank_account.account_holder_name": ("Jane Doe", "name"),
        "security_information.username": ("Janedoetrustee", "username"),
        ADDRESS: ("678 Bxidge Street", "address"),
    }
    paths = ["trustee_details[0].surname", ADDRESS]
    state = make_state(values, pages=1, boxes=dict.fromkeys(paths, BOX))
    ReconciliationAgent()(state)
    state.issues.append(  # as the cross-check writes it
        Issue(
            Severity.WARNING,
            IssueCode.OCR_DISAGREES,
            "a second read of the answer gives '678 Bridge Street'",
            ADDRESS,
            "ocr_cross_check",
            True,
        )
    )
    _flag(state, IssueCode.LOW_CONFIDENCE, ADDRESS)
    messages = " ".join(i.message for i in state.issues)
    assert "'tane'" in messages and "Bridge" in messages  # the report keeps them
    request, _ = VlmReviewAgent(FakeVlm(lambda r: {})).reader.build_request(paths, state)
    assert "tane" not in request.prompt.lower() and "Bridge" not in request.prompt
    assert "NAME_RECONCILED: a name was repaired" in request.prompt


def test_low_confidence_does_not_stop_a_field_being_asked_blind() -> None:
    """At the 0.9 threshold most fields the cross-check doubts are also low-confidence; that is
    not a doubt about what is written, so they are still asked without the first reading."""
    state = _state()
    _flag(state, IssueCode.LOW_CONFIDENCE, ADDRESS)
    request, _ = VlmReviewAgent(FakeVlm(lambda r: {})).reader.build_request([ADDRESS], state)
    assert "Bxidge" not in request.prompt and request.replay[2] == ((ADDRESS, 1, "blind"),)


def test_two_documents_never_share_a_question() -> None:
    """A recorded answer is about one document: the same field on another PDF is asked anew."""
    one, other = _state(), _state()
    one.document_id, other.document_id = "a" * 64, "b" * 64
    reader = VlmReviewAgent(FakeVlm(lambda r: {})).reader
    first, _ = reader.build_request([SURNAME], one)
    second, _ = reader.build_request([SURNAME], other)
    assert first.replay[:-1] == second.replay[:-1] and first.replay_key() != second.replay_key()
