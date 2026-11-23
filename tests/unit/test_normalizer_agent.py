"""The normalisation agent on hand-built states: repairs, idempotence across review rounds."""

from __future__ import annotations

from dataclasses import replace

import pytest

from agentic_extractor.agents import NormalizationAgent
from agentic_extractor.core.records import IssueCode, Kind
from tests.conftest import issue_codes, make_state


def test_normaliser_repairs_and_records_the_raw_reading() -> None:
    state = make_state({"donor_details.national_insurance_number": ("NI 32 45 6T A", "nino")})
    NormalizationAgent()(state)
    cand = state.candidates["donor_details.national_insurance_number"]
    assert cand.value == "NI324567A" and cand.raw == "NI 32 45 6T A"
    assert cand.repairs == 1 and cand.confidence == pytest.approx(0.95 * 0.85)
    # An identifier repaired is checked by a person, however sure the reading was.
    assert [i.code for i in state.issues] == [IssueCode.VALUE_REPAIRED]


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


def test_a_repaired_name_email_or_address_is_flagged_for_a_person_not_a_model() -> None:
    """However sure the repair, identity data is never rewritten silently: VALUE_REPAIRED,
    not reviewable (no model is asked, so no model's question changes), on every later run too."""
    from agentic_extractor.agents.normalizer import NormalizationAgent
    from agentic_extractor.core.records import IssueCode
    from tests.conftest import make_state

    state = make_state(
        {
            "donor_details.surname": ("D0e", "name"),
            "trustee_details[0].email_address": ("j.doe@gmai1.com", "email"),
            "donor_details.permanent_residential_address": ("1 Station Raad", "address"),
            "trustee_details[0].telephone_number": ("0I234567891", "phone"),
        },
        conf=0.99,
    )
    NormalizationAgent()(state)
    NormalizationAgent()(state)  # again, as after a review round: the flags stay
    repaired = [i for i in state.issues if i.code == IssueCode.VALUE_REPAIRED]
    assert sorted(str(i.path) for i in repaired) == [
        "donor_details.permanent_residential_address",
        "donor_details.surname",
        "trustee_details[0].email_address",
    ]
    assert not any(i.reviewable for i in repaired)
    assert state.candidates["donor_details.surname"].confidence > 0.75  # above the review bar


def test_a_value_from_the_text_layer_is_not_repaired() -> None:
    from agentic_extractor.agents.normalizer import NormalizationAgent
    from agentic_extractor.core.records import BBox, IssueCode
    from tests.conftest import make_state

    state = make_state(
        {"donor_details.surname": ("D0e", "name")},
        pages=1,
        boxes={"donor_details.surname": BBox(0.1, 0.1, 0.2, 0.12)},
        source="rules_extractor",
    )
    state.pages[0].has_text_layer = True
    NormalizationAgent()(state)
    cand = state.candidates["donor_details.surname"]
    assert cand.value == "D0e" and cand.repairs == 0
    assert {i.code for i in state.issues} == {IssueCode.INVALID_FORMAT}


# A reading of each identifier kind that needs a repair, sure enough to pass the review bar.
REPAIRABLE: dict[Kind, tuple[str, str]] = {
    "name": ("donor_details.surname", "D0e"),
    "email": ("trustee_details[0].email_address", "j.doe@gmai1.com"),
    "address": ("donor_details.permanent_residential_address", "H56 Main streer"),
    "nino": ("donor_details.national_insurance_number", "A812345GC"),
    "sort_code": ("nominated_bank_account.sort_code", "I2-34-S6"),
    "account_number": ("nominated_bank_account.account_number", "I234S678"),
    "postcode": ("donor_details.postcode", "B16BQG"),
    "date": ("donor_details.date_of_birth", "O1/O1/198O"),
}


@pytest.mark.parametrize("kind", sorted(REPAIRABLE))  # each a Kind
@pytest.mark.parametrize("conf", [1.0, 0.99, 0.95, 0.9])
def test_a_repaired_identifier_is_never_both_unflagged_and_above_the_bar(
    kind: Kind, conf: float
) -> None:
    """For every identifier kind, at any confidence: a repair is flagged for a person."""
    from agentic_extractor.core.records import IssueCode
    from agentic_extractor.metrics import flagged_paths

    path, raw = REPAIRABLE[kind]
    state = make_state({path: (raw, kind)}, conf=conf)
    NormalizationAgent()(state)
    cand = state.candidates[path]
    assert cand.repairs, (kind, cand.value)  # the reading needed a repair
    assert path in flagged_paths(state), (kind, cand.confidence)
    assert IssueCode.VALUE_REPAIRED in {i.code for i in state.issues if i.path == path}


def test_a_repair_to_any_critical_field_is_flagged() -> None:
    """A kind not on the list (a reference) is flagged when the form calls the field critical."""
    from agentic_extractor.core.records import IssueCode

    path = "trust_registration_details.HMRC_unique_reference_number"
    state = make_state({path: ("URN-ABCD-12345 6", "reference")}, conf=0.99)
    state.form = replace(state.form, critical_fields=(path,))
    state.candidates[path].notes.append("x")  # unrelated note: no effect
    NormalizationAgent()(state)
    repaired = [i for i in state.issues if i.code == IssueCode.VALUE_REPAIRED]
    assert [i.path for i in repaired] == ([path] if state.candidates[path].repairs else [])


def test_a_doubt_follows_the_candidates_flags_not_the_wording_of_its_notes() -> None:
    """Notes are history for people: a note that reads like a marker decides nothing, and a
    flag decides with no note at all."""
    from agentic_extractor.agents.normalizer import REPAIRED_IDENTITY
    from agentic_extractor.core.records import CandidateFlag

    noted, flagged = "donor_details.surname", "trustee_details[0].surname"
    state = make_state({noted: ("Doe", "name"), flagged: ("Roe", "name")})
    state.amend(noted, notes=[REPAIRED_IDENTITY])
    state.amend(flagged, flags={CandidateFlag.REPAIRED_IDENTITY})
    NormalizationAgent()(state)
    assert issue_codes(state)["VALUE_REPAIRED"] == {flagged}
