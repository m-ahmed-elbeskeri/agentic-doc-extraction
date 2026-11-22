"""Reconciliation, validation and synthesis agents on hand-built blackboards."""

from __future__ import annotations

from datetime import date

import pytest

from agentic_extractor.agents import ReconciliationAgent, ValidationAgent
from agentic_extractor.core.document import build_document
from agentic_extractor.core.records import BBox, FieldCandidate, IssueCode, Severity
from agentic_extractor.forms import form_contract
from agentic_extractor.forms.aj_bell_bare_trust.context import age_on
from agentic_extractor.forms.aj_bell_bare_trust.field_rules import nino_prefix_issued
from tests.conftest import issue_codes, make_state


# ------------------------------------------------------------------ reconciler
def test_reconciler_repairs_single_ocr_slip_with_cross_field_evidence() -> None:
    state = make_state(
        {
            "trustee_details[0].surname": ("Tane", "name"),
            "trustee_details[0].forenames": ("Doe", "name"),
            "nominated_bank_account.account_holder_name": ("Jane Doe", "name"),
            "data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name"),
            "security_information.username": ("Janedoetrustee", "username"),
        }
    )
    ReconciliationAgent()(state)
    cand = state.candidates["trustee_details[0].surname"]
    assert cand.value == "Jane"
    assert any("reconciled 'tane' -> 'jane'" in n for n in cand.notes)
    assert cand.source == "reconciler" and cand.repairs == 1  # who changed it, as a repair


def test_a_reconciled_name_is_cased_as_the_names_that_agree_with_it() -> None:
    """Not by str.title(): ``mcdonald`` mended to agree with ``McDonald`` is ``McDonald``."""
    state = make_state(
        {
            "trustee_details[0].surname": ("Mcdomald", "name"),
            "nominated_bank_account.account_holder_name": ("Jane McDonald", "name"),
            "data_privacy_statement.trustee_signatures[0].name": ("Jane McDonald", "name"),
        }
    )
    ReconciliationAgent()(state)
    assert state.candidates["trustee_details[0].surname"].value == "McDonald"


def test_reconciler_records_no_repair_that_changes_nothing() -> None:
    """In ``tane123@x.com`` the token ``tane`` is followed by a digit, where no word boundary
    falls: the replacement cannot apply, so nothing is revised or flagged."""
    state = make_state(
        {
            "trustee_details[0].email_address": ("tane123@x.com", "email"),
            "nominated_bank_account.account_holder_name": ("Jane Doe", "name"),
            "data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name"),
        }
    )
    ReconciliationAgent()(state)
    cand = state.candidates["trustee_details[0].email_address"]
    assert cand.value == "tane123@x.com" and cand.repairs == 0 and cand.source != "reconciler"
    assert "NAME_RECONCILED" not in issue_codes(state)


def test_reconciler_never_overrides_a_models_answer() -> None:
    # A model read "Tane" on the page; a repeated OCR slip elsewhere must not undo that.
    state = make_state(
        {
            "trustee_details[0].surname": ("Tane", "name"),
            "nominated_bank_account.account_holder_name": ("Jane Doe", "name"),
            "data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name"),
        }
    )
    state.review.record("trustee_details[0].surname", 0.99, "Tane")
    ReconciliationAgent()(state)
    assert state.candidates["trustee_details[0].surname"].value == "Tane"


def test_reconciler_leaves_genuinely_different_names_alone() -> None:
    state = make_state(
        {
            "donor_details.forenames": ("John", "name"),
            "beneficiary_details.surname": ("Janice", "name"),
            "nominated_bank_account.account_holder_name": ("Jane Doe", "name"),
            "data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name"),
        }
    )
    ReconciliationAgent()(state)
    assert state.candidates["donor_details.forenames"].value == "John"
    assert state.candidates["beneficiary_details.surname"].value == "Janice"


def test_reconciler_merges_only_a_plausible_misread() -> None:
    """One letter added or dropped is another name (Ann, Anna); in a short name only a
    look-alike letter is a misread (Tane is Jane; Dane is someone else)."""
    from agentic_extractor.agents.reconciler import plausible_misread

    assert plausible_misread("tane", "jane") and plausible_misread("dse", "doe")
    assert plausible_misread("marphy", "murphy")
    assert not plausible_misread("ann", "anna") and not plausible_misread("jon", "john")
    assert not plausible_misread("dane", "jane") and not plausible_misread("mark", "mary")
    state = make_state(
        {
            "trustee_details[0].forenames": ("Ann", "name"),
            "nominated_bank_account.account_holder_name": ("Anna Doe", "name"),
            "data_privacy_statement.trustee_signatures[0].name": ("Anna Doe", "name"),
        }
    )
    ReconciliationAgent()(state)
    assert state.candidates["trustee_details[0].forenames"].value == "Ann"


# ------------------------------------------------------------------ validator
def test_validator_business_rules() -> None:
    state = make_state(
        {
            "trustee_details[0].surname": ("Jane", "name"),
            "trustee_details[0].forenames": ("Doe", "name"),
            "trustee_details[0].national_insurance_number": ("NI456789B", "nino"),
            "trustee_details[0].date_of_birth": ("2030-01-01", "date"),
            "trustee_details[0].existing_aj_bell_account": (True, "bool"),
            "nominated_bank_account.account_holder_name": ("Bob Smith", "name"),
            "data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name"),
            "data_privacy_statement.trustee_signatures[0].date": ("2025-02-13", "date"),
        }
    )
    ValidationAgent(today=date(2025, 6, 1))(state)
    found = issue_codes(state)
    assert "trustee_details[0].national_insurance_number" in found["NINO_PREFIX_NOT_ISSUED"]
    assert "trustee_details[0].date_of_birth" in found["DATE_IN_FUTURE"]
    assert "ACCOUNT_NUMBER_MISSING" in found
    assert "ACCOUNT_HOLDER_NOT_TRUSTEE" in found
    assert "SIGNATURE_MISSING" in found
    assert "trustee_details[0].surname" in found["NAME_ORDER_SUSPECTED"]
    assert "trustee_details[0].date_of_birth" in state.review.queue


def test_validator_low_confidence_queues_review() -> None:
    path = "donor_details.surname"
    state = make_state({path: ("Doe", "name")}, conf=0.4, boxes={path: BBox(0.1, 0.1, 0.5, 0.2)})
    ValidationAgent()(state)
    assert state.review.queue == (path,)  # it has a place on the page to show a model


def test_validator_schema_errors_are_reported() -> None:
    state = make_state({"donor_details.date_of_birth": ("31/31/1980", "date")})
    ValidationAgent()(state)
    assert "SCHEMA_VIOLATION" in issue_codes(state)


def test_nino_prefix_rules() -> None:
    assert nino_prefix_issued("AB123456C")
    assert not nino_prefix_issued("NI123456C")  # 'I' never used as 2nd letter
    assert not nino_prefix_issued("GB123456A")


def test_age_on() -> None:
    assert age_on("1990-01-01", date(2025, 2, 13)) == 35
    assert age_on("bad", date(2025, 1, 1)) is None


# ------------------------------------------------------------------ synthesis
def test_synthesis_prunes_blank_records_and_keeps_meaningful_nulls() -> None:
    cands = {
        "beneficiary_details.surname": FieldCandidate(
            "beneficiary_details.surname", "Janice", 1, "t"
        ),
        "beneficiary_details.national_insurance_number": FieldCandidate(
            "beneficiary_details.national_insurance_number", None, 1, "t"
        ),
        "trustee_details[0].surname": FieldCandidate("trustee_details[0].surname", "Jane", 1, "t"),
        "trustee_details[1].existing_account_number": FieldCandidate(
            "trustee_details[1].existing_account_number", None, 1, "t"
        ),
        "trustee_details[1].surname": FieldCandidate("trustee_details[1].surname", None, 1, "t"),
        "not_in_schema.x": FieldCandidate("not_in_schema.x", "y", 1, "t"),
    }
    doc = build_document(cands, form_contract("aj_bell_bare_trust").schema)
    assert doc == {
        "trustee_details": [{"surname": "Jane"}],
        "beneficiary_details": {"surname": "Janice", "national_insurance_number": None},
    }
    assert list(doc) == ["trustee_details", "beneficiary_details"]  # schema order


def test_a_blank_record_before_a_filled_one_keeps_the_records_numbered() -> None:
    """Trustee 2 filled in with trustee 1 blank: the output still says trustee_details[1], as
    the report's checks and boxes do, and as its signature trustee_signatures[1] does."""
    cands = {
        "trustee_details[1].surname": FieldCandidate("trustee_details[1].surname", "Roe", 1, "t"),
        "trustee_details[2].surname": FieldCandidate("trustee_details[2].surname", None, 1, "t"),
    }
    doc = build_document(cands, form_contract("aj_bell_bare_trust").schema)
    assert doc == {"trustee_details": [{}, {"surname": "Roe"}]}


def test_synthesizer_quarantines_contract_violations() -> None:
    from agentic_extractor.agents import SynthesisAgent

    state = make_state(
        {
            "beneficiary_details.date_of_birth": ("1/2015", "date"),  # unparseable -> invalid
            "beneficiary_details.surname": ("Janice", "name"),
        }
    )
    SynthesisAgent()(state)
    assert state.output == {"beneficiary_details": {"surname": "Janice"}}
    assert "QUARANTINED" in issue_codes(state)
    assert state.candidates["beneficiary_details.date_of_birth"].value == "1/2015"  # kept in report


def test_a_violation_no_value_can_fix_is_reported_not_emitted_silently(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A schema rule about the shape (`required`, `minItems`) cannot be fixed by leaving out
    one value: the synthesiser says so with an error instead of passing it off as valid."""
    from agentic_extractor.agents import SynthesisAgent, synthesizer
    from agentic_extractor.core.records import Issue

    shape = Issue(Severity.ERROR, IssueCode.SCHEMA_VIOLATION, "'donor_details' is required", "")
    monkeypatch.setattr(synthesizer, "validate_document", lambda doc, schema: [shape])
    state = make_state({"beneficiary_details.surname": ("Janice", "name")})
    SynthesisAgent()(state)
    errors = [i for i in state.issues if i.code == IssueCode.SCHEMA_VIOLATION]
    assert len(errors) == 1 and errors[0].severity == Severity.ERROR
    assert "'donor_details' is required" in errors[0].message


def test_validator_flags_missing_identity_fields_it_could_locate() -> None:
    from agentic_extractor.core.records import BBox

    state = make_state({"donor_details.surname": ("Doe", "name")})
    state.regions["donor_details.forenames"] = (2, BBox(0.1, 0.1, 0.9, 0.15))
    ValidationAgent()(state)
    found = issue_codes(state)
    assert found["MISSING_FIELD"] == {"donor_details.forenames"}  # DOB has no region: not flagged
    assert "donor_details.forenames" in state.review.queue


def test_every_agent_says_what_it_does_for_the_pipeline_diagram() -> None:
    from agentic_extractor import agents
    from agentic_extractor.agents.base import Agent, ReviewAgent

    concrete = [
        cls
        for cls in vars(agents).values()
        if isinstance(cls, type) and issubclass(cls, Agent) and cls not in (Agent, ReviewAgent)
    ]
    assert len(concrete) >= 11 and all(cls.role for cls in concrete)


def test_an_attachment_page_belongs_to_no_section_and_the_form_carries_on_after_it() -> None:
    """A page without the form's footer (a letter attached to the form) is routed to no
    section; the form page after it continues the section the last form page was in."""
    from agentic_extractor.agents.layout import LayoutAgent
    from agentic_extractor.core.records import BBox, TextLine, TextSource

    state = make_state(pages=3)
    footer = state.template.footer
    assert footer is not None

    def line(text: str, y: float, page: int) -> TextLine:
        return TextLine(text, BBox(0.1, y, 0.6, y + 0.02), 0.99, page, TextSource.OCR)

    footer_text = "AJ Bell Bare trust Dealing account application form"
    state.pages[0].lines = [
        line("Section B - Details of donor", 0.1, 1),
        line(footer_text, 0.95, 1),
    ]
    state.pages[1].lines = [line("Dear trustee, your trust is registered", 0.1, 2)]
    state.pages[2].lines = [line("Postcode", 0.2, 3), line(footer_text, 0.95, 3)]
    LayoutAgent()(state)
    assert [s for s, _, _ in state.pages[0].section_spans] == ["donor"]
    assert state.pages[1].section_spans == [] and 2 not in state.form_pages
    assert [s for s, _, _ in state.pages[2].section_spans] == ["donor"]
