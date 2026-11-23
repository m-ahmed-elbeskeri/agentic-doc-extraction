"""Cross-field business rules of the validation agent, one rule at a time."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from typing import Any

import pytest

from agentic_extractor.agents import ValidationAgent
from agentic_extractor.config import Settings
from agentic_extractor.core.records import BBox, Kind, Severity
from agentic_extractor.core.state import DocumentState
from agentic_extractor.loading import load_settings
from tests.conftest import issue_codes, make_state

TODAY = date(2025, 6, 1)
SIGNED: dict[str, tuple[Any, Kind]] = {
    "data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name"),
    "data_privacy_statement.trustee_signatures[0].date": ("2025-02-13", "date"),
    "data_privacy_statement.trustee_signatures[0].signature": ("[signature present]", "text"),
}
TRUSTEE: dict[str, tuple[Any, Kind]] = {
    "trustee_details[0].surname": ("Doe", "name"),
    "trustee_details[0].forenames": ("Jane", "name"),
}


def validate(
    values: Mapping[str, tuple[Any, Kind]], settings: Settings | None = None
) -> DocumentState:
    state = make_state(values, settings=settings)
    state.today = TODAY
    ValidationAgent()(state)
    return state


def issues_with(state: DocumentState, code: str) -> list[Any]:
    return [i for i in state.issues if i.code == code]


# ------------------------------------------------------------------ people
def test_missing_identity_field_is_flagged_only_where_the_answer_box_was_found() -> None:
    state = make_state({"donor_details.surname": ("Doe", "name")})
    state.regions["donor_details.forenames"] = (2, BBox(0.1, 0.1, 0.9, 0.15))
    state.today = TODAY
    ValidationAgent()(state)
    assert issue_codes(state)["MISSING_FIELD"] == {"donor_details.forenames"}


def test_name_order_flagged_when_a_forename_is_another_persons_surname() -> None:
    state = validate(
        {
            "donor_details.surname": ("Smith", "name"),
            "donor_details.forenames": ("Doe", "name"),  # Doe is the trustee's surname
            **TRUSTEE,
        }
    )
    assert issue_codes(state)["NAME_ORDER_SUSPECTED"] == {"donor_details.surname"}


def test_name_order_not_flagged_for_a_consistent_family() -> None:
    state = validate(
        {
            "donor_details.surname": ("Doe", "name"),
            "donor_details.forenames": ("John", "name"),
            **TRUSTEE,
            **SIGNED,
        }
    )
    assert "NAME_ORDER_SUSPECTED" not in issue_codes(state)


# ------------------------------------------------------------------ trustees
def test_trustee_under_age_on_the_signature_date() -> None:
    # 17 on the day the form was signed, although 18 by "today".
    state = validate(
        {**TRUSTEE, "trustee_details[0].date_of_birth": ("2007-06-01", "date")} | SIGNED
    )
    [issue] = issues_with(state, "TRUSTEE_UNDER_AGE")
    assert issue.path == "trustee_details[0].date_of_birth"
    assert issue.reviewable and "trustee_details[0].date_of_birth" in state.review.queue
    assert "17 on 2025-02-13" in issue.message and "18+" in issue.message


def test_trustee_of_age_is_not_flagged() -> None:
    state = validate(
        {**TRUSTEE, "trustee_details[0].date_of_birth": ("1990-01-01", "date")} | SIGNED
    )
    assert "TRUSTEE_UNDER_AGE" not in issue_codes(state)


def test_trustee_minimum_age_comes_from_the_config() -> None:
    given = {"validation": {"aj_bell_bare_trust": {"trustee_min_age": 21}}}
    settings = load_settings(overrides=given, environ={})
    values = {**TRUSTEE, "trustee_details[0].date_of_birth": ("2005-01-01", "date")} | SIGNED
    [issue] = issues_with(validate(values, settings), "TRUSTEE_UNDER_AGE")
    assert "20 on 2025-02-13" in issue.message and "21+" in issue.message


def test_existing_account_and_account_number_must_agree() -> None:
    ticked = validate({**TRUSTEE, "trustee_details[0].existing_aj_bell_account": (True, "bool")})
    assert issue_codes(ticked)["ACCOUNT_NUMBER_MISSING"] == {
        "trustee_details[0].existing_account_number"
    }
    unticked = validate(
        {
            **TRUSTEE,
            "trustee_details[0].existing_aj_bell_account": (False, "bool"),
            "trustee_details[0].existing_account_number": ("AJB123456", "text"),
        }
    )
    assert "ACCOUNT_NUMBER_MISSING" not in issue_codes(unticked)
    assert issue_codes(unticked)["ACCOUNT_NUMBER_UNEXPECTED"] == {
        "trustee_details[0].existing_account_number"
    }


@pytest.mark.parametrize("prefix", ["trustee_details[0]", "beneficiary_details"])
def test_non_uk_details_missing(prefix: str) -> None:
    state = validate(
        {f"{prefix}.surname": ("Doe", "name"), f"{prefix}.born_in_uk": (False, "bool")}
    )
    [issue] = issues_with(state, "NON_UK_DETAILS_MISSING")
    assert issue.path == f"{prefix}.not_born_in_uk" and issue.severity == Severity.WARNING


@pytest.mark.parametrize("prefix", ["trustee_details[0]", "beneficiary_details"])
def test_non_uk_details_given(prefix: str) -> None:
    state = validate(
        {
            f"{prefix}.surname": ("Doe", "name"),
            f"{prefix}.born_in_uk": (False, "bool"),
            f"{prefix}.not_born_in_uk.country_of_birth": ("France", "text"),
        }
    )
    assert "NON_UK_DETAILS_MISSING" not in issue_codes(state)


# ------------------------------------------------------------------ beneficiary, bank, donor
def test_adult_beneficiary_is_noted() -> None:
    state = validate({"beneficiary_details.date_of_birth": ("2000-01-01", "date")})
    [issue] = issues_with(state, "BENEFICIARY_ADULT")
    assert issue.severity == Severity.INFO and issue.path == "beneficiary_details.date_of_birth"
    child = validate({"beneficiary_details.date_of_birth": ("2015-01-01", "date")})
    assert "BENEFICIARY_ADULT" not in issue_codes(child)


def test_account_holder_must_be_a_trustee() -> None:
    other = validate(
        {**TRUSTEE, "nominated_bank_account.account_holder_name": ("Bob Smith", "name")}
    )
    assert "ACCOUNT_HOLDER_NOT_TRUSTEE" in issue_codes(other)
    same = validate({**TRUSTEE, "nominated_bank_account.account_holder_name": ("Jane Doe", "name")})
    assert "ACCOUNT_HOLDER_NOT_TRUSTEE" not in issue_codes(same)


def test_deceased_donor_with_an_address() -> None:
    state = validate(
        {
            "donor_details.deceased": (True, "bool"),
            "donor_details.permanent_residential_address": ("1 High St", "address"),
        }
    )
    assert issue_codes(state)["DECEASED_DONOR_HAS_ADDRESS"] == {
        "donor_details.permanent_residential_address"
    }


# ------------------------------------------------------------------ signatures
def test_a_signature_date_in_the_future_is_raised_once() -> None:
    """The generic future-date check covers signature dates: no second, form-specific issue."""
    state = validate({"data_privacy_statement.trustee_signatures[0].date": ("2026-01-01", "date")})
    path = "data_privacy_statement.trustee_signatures[0].date"
    assert [i.code for i in state.issues if i.path == path] == ["DATE_IN_FUTURE"]
    assert path in state.review.queue


def test_signature_missing_beside_a_name() -> None:
    state = validate({"data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name")})
    assert issue_codes(state)["SIGNATURE_MISSING"] == {
        "data_privacy_statement.trustee_signatures[0].signature"
    }


def test_form_with_trustees_but_no_signature_block() -> None:
    state = validate(TRUSTEE)
    assert issue_codes(state)["NOT_SIGNED"] == {"data_privacy_statement"}
    assert "NOT_SIGNED" not in issue_codes(validate(TRUSTEE | SIGNED))


def test_a_clean_record_raises_no_cross_field_issue() -> None:
    state = validate(
        {
            **TRUSTEE,
            "trustee_details[0].date_of_birth": ("1990-01-01", "date"),
            "trustee_details[0].existing_aj_bell_account": (False, "bool"),
            "trustee_details[0].born_in_uk": (True, "bool"),
            "beneficiary_details.surname": ("Doe", "name"),
            "beneficiary_details.forenames": ("Janice", "name"),
            "beneficiary_details.date_of_birth": ("2015-01-01", "date"),
            "nominated_bank_account.account_holder_name": ("Jane Doe", "name"),
        }
        | SIGNED
    )
    assert issue_codes(state) == {}
