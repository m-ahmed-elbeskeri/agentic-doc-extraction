"""The AJ Bell bare-trust form's business rules: checks that need more than one field.

Each rule is a small, pure function over the assembled document that yields
:class:`Finding`\\ s; the validation agent turns them into issues. Rules are listed in
registries and applied in registry order (the order decides the order of the issues, and so of
the review queue):

* :data:`PERSON_RULES` run on every person record: the donor, each trustee, the beneficiary.
* :data:`TRUSTEE_RULES` and :data:`BENEFICIARY_RULES` run on one kind of record.
* :data:`DOCUMENT_RULES` look across sections.

Rules that hold for any application form about people come first in each registry; the ones
that encode the AJ Bell bare-trust form's own instructions are marked ``(AJ Bell form)``. To add
a rule, write a function with the registry's signature and append it to the registry.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator

from agentic_extractor.core.field_paths import get_path
from agentic_extractor.core.records import IssueCode, Severity
from agentic_extractor.forms.aj_bell_bare_trust.codes import BareTrustCode
from agentic_extractor.forms.aj_bell_bare_trust.context import (
    Record,
    RuleContext,
    age_on,
    norm_name,
)
from agentic_extractor.forms.aj_bell_bare_trust.settings import BareTrustSettings
from agentic_extractor.forms.contract import Finding, RuleInputs

RecordRule = Callable[[str, Record, RuleContext], Iterator[Finding]]
DocumentRule = Callable[[RuleContext], Iterator[Finding]]


# --------------------------------------------------------------------------- person rules
_IDENTITY_FIELDS = (
    ("surname", "surname"),
    ("forenames", "forename"),
    ("date_of_birth", "date of birth"),
)


def missing_identity_fields(prefix: str, person: Record, ctx: RuleContext) -> Iterator[Finding]:
    """A core identity field left empty although the template located its answer box."""
    for key, noun in _IDENTITY_FIELDS:
        path = f"{prefix}.{key}"
        if not person.get(key) and path in ctx.located:
            yield Finding(
                Severity.WARNING,
                IssueCode.MISSING_FIELD,
                f"No {noun} was read for this person",
                path,
                reviewable=True,
            )


def name_order_suspected(prefix: str, person: Record, ctx: RuleContext) -> Iterator[Finding]:
    """Surname and forenames look swapped: the other names on the form say so."""
    surname, forenames = norm_name(person.get("surname")), norm_name(person.get("forenames"))
    if not (surname and forenames):
        return
    written_swapped = (
        f"{surname} {forenames}" in ctx.reference_names
        and f"{forenames} {surname}" not in ctx.reference_names
    )
    forename_is_a_family_name = forenames in ctx.family_names - {surname}
    if written_swapped or forename_is_a_family_name:
        yield Finding(
            Severity.WARNING,
            IssueCode.NAME_ORDER_SUSPECTED,
            f"surname {person.get('surname')!r} / forenames {person.get('forenames')!r}"
            " look swapped (cross-checked against other names on the form); values "
            "are kept exactly as written",
            f"{prefix}.surname",
        )


def non_uk_details_present(prefix: str, person: Record, ctx: RuleContext) -> Iterator[Finding]:
    """'Not born in the UK' ticked: the non-UK details must be filled in."""
    if person.get("born_in_uk") is False and not person.get("not_born_in_uk"):
        yield Finding(
            Severity.WARNING,
            BareTrustCode.NON_UK_DETAILS_MISSING,
            "'No' ticked for UK birth/citizenship but the non-UK section is empty",
            f"{prefix}.not_born_in_uk",
        )


# --------------------------------------------------------------------------- trustee rules
def existing_account_consistent(
    prefix: str, trustee: Record, ctx: RuleContext
) -> Iterator[Finding]:
    """(AJ Bell form) The existing-account tick and the account number must agree."""
    has_account = trustee.get("existing_aj_bell_account")
    number = trustee.get("existing_account_number")
    path = f"{prefix}.existing_account_number"
    if has_account is True and not number:
        yield Finding(
            Severity.WARNING,
            BareTrustCode.ACCOUNT_NUMBER_MISSING,
            "existing AJ Bell account ticked but no account number given",
            path,
            reviewable=True,
        )
    if has_account is False and number:
        yield Finding(
            Severity.WARNING,
            BareTrustCode.ACCOUNT_NUMBER_UNEXPECTED,
            "account number given although 'No existing account' is ticked",
            path,
        )


def trustee_of_age(prefix: str, trustee: Record, ctx: RuleContext) -> Iterator[Finding]:
    """A trustee must be at least ``validation.aj_bell_bare_trust.trustee_min_age`` when the
    form is signed."""
    minimum = ctx.settings.trustee_min_age
    age = age_on(str(trustee.get("date_of_birth", "")), ctx.reference_day)
    if age is not None and age < minimum:
        yield Finding(
            Severity.WARNING,
            BareTrustCode.TRUSTEE_UNDER_AGE,
            f"trustee is {age} on {ctx.reference_day}; declaration requires {minimum}+",
            f"{prefix}.date_of_birth",
            reviewable=True,
        )


# --------------------------------------------------------------------------- beneficiary rules
def beneficiary_minor(prefix: str, beneficiary: Record, ctx: RuleContext) -> Iterator[Finding]:
    """A bare trust is usually for a child (under ``validation.beneficiary_max_age``)."""
    age = age_on(str(beneficiary.get("date_of_birth", "")), ctx.reference_day)
    if age is not None and age >= ctx.settings.beneficiary_max_age:
        yield Finding(
            Severity.INFO,
            BareTrustCode.BENEFICIARY_ADULT,
            f"beneficiary is {age}; bare trusts are usually for under-18s",
            f"{prefix}.date_of_birth",
        )


# --------------------------------------------------------------------------- document rules
def account_holder_is_trustee(ctx: RuleContext) -> Iterator[Finding]:
    """(AJ Bell form) The nominated bank account must be in a trustee's name."""
    holder = norm_name(get_path(ctx.doc, "nominated_bank_account.account_holder_name"))
    if not (holder and ctx.trustees):
        return
    trustee_tokens = [
        {*norm_name(t.get("surname")).split(), *norm_name(t.get("forenames")).split()}
        for t in ctx.trustees
    ]
    if not any(set(holder.split()) <= tokens for tokens in trustee_tokens if tokens):
        yield Finding(
            Severity.WARNING,
            BareTrustCode.ACCOUNT_HOLDER_NOT_TRUSTEE,
            f"bank account holder {holder!r} does not match any trustee (the form "
            "requires the account to be in a trustee's name)",
            "nominated_bank_account.account_holder_name",
        )


def deceased_donor_without_address(ctx: RuleContext) -> Iterator[Finding]:
    """(AJ Bell form) A deceased donor's address is to be left blank."""
    donor = ctx.doc.get("donor_details") or {}
    if donor.get("deceased") is True and donor.get("permanent_residential_address"):
        yield Finding(
            Severity.WARNING,
            BareTrustCode.DECEASED_DONOR_HAS_ADDRESS,
            "donor marked deceased but an address was given (form says leave blank)",
            "donor_details.permanent_residential_address",
        )


def signature_blocks_complete(ctx: RuleContext) -> Iterator[Finding]:
    """(AJ Bell form) A started signature block is signed. (A signature date in the future is
    the validator's generic DATE_IN_FUTURE, as for every date: not raised twice.)"""
    for i, sig in enumerate(ctx.signatures):
        path = f"data_privacy_statement.trustee_signatures[{i}]"
        if (sig.get("name") or sig.get("date")) and not sig.get("signature"):
            yield Finding(
                Severity.WARNING,
                IssueCode.SIGNATURE_MISSING,
                f"trustee signature block {i + 1} has a name/date but no signature",
                f"{path}.signature",
            )


def form_signed(ctx: RuleContext) -> Iterator[Finding]:
    """(AJ Bell form) At least one trustee completes the signature block."""
    if ctx.trustees and not ctx.signatures and ctx.signature_section_found:
        yield Finding(
            Severity.WARNING,
            IssueCode.NOT_SIGNED,
            "no trustee completed the signature block",
            "data_privacy_statement",
        )


# --------------------------------------------------------------------------- registries
PERSON_RULES: tuple[RecordRule, ...] = (missing_identity_fields, name_order_suspected)
TRUSTEE_RULES: tuple[RecordRule, ...] = (
    existing_account_consistent,
    non_uk_details_present,
    trustee_of_age,
)
BENEFICIARY_RULES: tuple[RecordRule, ...] = (beneficiary_minor, non_uk_details_present)
DOCUMENT_RULES: tuple[DocumentRule, ...] = (
    account_holder_is_trustee,
    deceased_donor_without_address,
    signature_blocks_complete,
    form_signed,
)


def findings(inputs: RuleInputs) -> Iterator[Finding]:
    """Every registered rule's findings on a document of this form, in registry order."""
    yield from cross_field_findings(
        RuleContext.build(
            inputs.doc,
            BareTrustSettings.from_config(inputs.config),
            inputs.today,
            located=inputs.located,
            # The first trustee's signature block: the form is not valid without it.
            signature_section_found="signature_1" in inputs.sections_found,
        )
    )


def cross_field_findings(ctx: RuleContext) -> Iterator[Finding]:
    """Every registered rule's findings, in registry order."""
    for prefix, person in ctx.people():
        for rule in PERSON_RULES:
            yield from rule(prefix, person, ctx)
    for i, trustee in enumerate(ctx.trustees):
        for rule in TRUSTEE_RULES:
            yield from rule(f"trustee_details[{i}]", trustee, ctx)
    beneficiary = ctx.doc.get("beneficiary_details") or {}
    for rule in BENEFICIARY_RULES:
        yield from rule("beneficiary_details", beneficiary, ctx)
    for doc_rule in DOCUMENT_RULES:
        yield from doc_rule(ctx)
