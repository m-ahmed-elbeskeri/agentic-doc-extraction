"""The normalisation agent on hand-built states: repairs, idempotence across review rounds."""

from __future__ import annotations

import pytest

from agentic_extractor.agents import NormalizationAgent
from agentic_extractor.core.records import IssueCode
from tests.conftest import issue_codes, make_state


def test_normaliser_repairs_and_records_the_raw_reading() -> None:
    state = make_state({"donor_details.national_insurance_number": ("NI 32 45 6T A", "nino")})
    NormalizationAgent()(state)
    cand = state.candidates["donor_details.national_insurance_number"]
    assert cand.value == "NI324567A" and cand.raw == "NI 32 45 6T A"
    assert cand.repairs == 1 and cand.confidence == pytest.approx(0.95 * 0.85)
    assert not state.issues


def test_normaliser_is_idempotent_across_review_rounds() -> None:
    state = make_state(
        {
            "donor_details.date_of_birth": ("31/31/1980", "date"),
            "donor_details.national_insurance_number": ("NI 32 45 6T A", "nino"),
        }
    )
    agent = NormalizationAgent()
    for _ in range(3):  # hybrid runs it once, then again after each review round
        agent(state)
    invalid = [i for i in state.issues if i.code == IssueCode.INVALID_FORMAT]
    assert [i.path for i in invalid] == ["donor_details.date_of_birth"]  # one issue, not three
    assert state.candidates["donor_details.date_of_birth"].confidence == pytest.approx(0.95 * 0.5)
    nino = state.candidates["donor_details.national_insurance_number"]
    assert nino.repairs == 1 and nino.confidence == pytest.approx(0.95 * 0.85)


def test_normaliser_drops_the_issue_once_the_value_is_fixed() -> None:
    state = make_state({"donor_details.date_of_birth": ("31/31/1980", "date")})
    agent = NormalizationAgent()
    agent(state)
    state.candidates["donor_details.date_of_birth"].value = "1980-01-31"  # e.g. a reviewer
    agent(state)
    assert IssueCode.INVALID_FORMAT not in issue_codes(state)


def test_a_new_invalid_value_is_penalised_again() -> None:
    state = make_state({"donor_details.date_of_birth": ("31/31/1980", "date")})
    agent = NormalizationAgent()
    agent(state)
    cand = state.candidates["donor_details.date_of_birth"]
    cand.value, cand.confidence = "32/13/1980", 0.9
    agent(state)
    assert cand.confidence == pytest.approx(0.45)


def test_a_date_that_reads_two_ways_is_flagged_until_a_model_settles_it() -> None:
    """'21111980' is 2/1/1980 with both slashes read as 1, or 21/11/1980 as DDMMYYYY: the
    first is kept, as before, but it is a guess, so a person or a model must check it."""
    path = "donor_details.date_of_birth"
    state = make_state({path: ("21111980", "date")})
    NormalizationAgent()(state)
    assert state.candidates[path].value == "1980-01-02"
    assert issue_codes(state)["DATE_AMBIGUOUS"] == {path}
    NormalizationAgent()(state)  # a re-check, after a review round: the doubt is kept
    assert issue_codes(state)["DATE_AMBIGUOUS"] == {path}
    state.review.record(path, 0.95, "1980-01-02")
    NormalizationAgent()(state)
    assert "DATE_AMBIGUOUS" not in issue_codes(state)


def test_an_unambiguous_date_repair_is_not_flagged_as_ambiguous() -> None:
    state = make_state({"donor_details.date_of_birth": ("01/02/1980", "date")})
    NormalizationAgent()(state)
    assert "DATE_AMBIGUOUS" not in issue_codes(state)


def test_a_name_whose_letters_change_is_a_repair_that_lowers_confidence() -> None:
    state = make_state({"donor_details.surname": ("D0e", "name")}, conf=0.9)
    NormalizationAgent()(state)
    cand = state.candidates["donor_details.surname"]
    assert cand.value == "Doe" and cand.raw == "D0e"
    assert cand.repairs == 1 and cand.confidence < 0.9
    assert any("'0' read as 'O'" in note for note in cand.notes)
