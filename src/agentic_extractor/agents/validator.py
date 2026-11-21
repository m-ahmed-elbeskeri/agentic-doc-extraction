"""Validation agent: schema conformance, field rules and cross-field business checks.

It is also the *critic* in the agent loop: issues it marks ``reviewable`` (plus any
low-confidence candidate) are queued for the VLM reviewer in hybrid mode.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from pydantic import ValidationError

from agentic_extractor.agents.base import Agent
from agentic_extractor.agents.synthesizer import build_document
from agentic_extractor.models import BareTrustApplication
from agentic_extractor.paths import get_path
from agentic_extractor.schema import validate_document
from agentic_extractor.state import DocumentState
from agentic_extractor.types import Severity

# HMRC never issues these prefixes / letters (gov.uk NIM39110).
_NINO_BAD_FIRST = set("DFIQUV")
_NINO_BAD_SECOND = set("DFIOQUV")
_NINO_BAD_PREFIXES = {"BG", "GB", "KN", "NK", "NT", "TN", "ZZ"}


def nino_prefix_issued(nino: str) -> bool:
    return not (
        len(nino) < 2
        or nino[0] in _NINO_BAD_FIRST
        or nino[1] in _NINO_BAD_SECOND
        or nino[:2] in _NINO_BAD_PREFIXES
    )


def age_on(dob: str, on: date) -> int | None:
    try:
        born = date.fromisoformat(dob)
    except ValueError:
        return None
    return on.year - born.year - ((on.month, on.day) < (born.month, born.day))


def _norm_name(text: Any) -> str:
    return " ".join(re.findall(r"[a-z]+", str(text or "").lower()))


class ValidationAgent(Agent):
    name = "validation"

    def __init__(self, today: date | None = None) -> None:
        super().__init__()
        self.today = today or date.today()

    def run(self, state: DocumentState) -> None:
        # Re-validation (after a review round) starts from a clean slate for this agent. A field
        # a model has since read (and the escalation agent re-read, if unsure) is no longer in
        # doubt just because two OCR reads disagreed.
        state.issues = [
            i
            for i in state.issues
            if i.agent != self.name and not (i.code == "OCR_DISAGREES" and i.path in state.reviewed)
        ]
        doc = build_document(state.candidates)
        for issue in validate_document(doc):
            reviewable = issue.path is not None and issue.path in state.candidates
            self.issue(
                state, Severity.ERROR, issue.code, issue.message, issue.path, reviewable=reviewable
            )
        self._domain_model(state, doc)
        self._field_rules(state, doc)
        self._cross_field_rules(state, doc)
        self._confidence(state)
        self._queue_reviews(state)

        counts = {s.value: sum(1 for i in state.issues if i.severity == s) for s in Severity}
        state.send(
            self.name,
            "reviewer" if state.review_queue else "synthesizer",
            "validated",
            f"{counts['error']} errors, {counts['warning']} warnings, {counts['info']} info; "
            f"{len(state.review_queue)} field(s) queued for review",
            {"counts": counts, "review_queue": list(state.review_queue)},
        )

    # ------------------------------------------------------------------ rules
    def _domain_model(self, state: DocumentState, doc: dict[str, Any]) -> None:
        """Typed Pydantic gate: formats the JSON-Schema contract leaves implicit."""
        flagged = {i.path for i in state.issues if i.agent == self.name}
        try:
            BareTrustApplication.model_validate(doc)
        except ValidationError as exc:
            for err in exc.errors():
                loc = [p for p in err["loc"] if not str(p).startswith("function-")]
                path = (
                    "".join(
                        f"[{p}]" if isinstance(p, int) else (f".{p}" if i else str(p))
                        for i, p in enumerate(loc)
                    )
                    or None
                )
                if path in flagged:
                    continue  # already reported by the JSON-Schema check
                self.issue(
                    state,
                    Severity.ERROR,
                    "DOMAIN_VALIDATION",
                    f"{err['msg']} (got {err.get('input')!r})",
                    path,
                    reviewable=path in state.candidates,
                )

    def _field_rules(self, state: DocumentState, doc: dict[str, Any]) -> None:
        strict = state.settings.validation.strict_nino_prefix
        for path, cand in state.candidates.items():
            value = cand.value
            if value is None:
                continue
            if (
                cand.kind == "nino"
                and isinstance(value, str)
                and len(value) == 9
                and not nino_prefix_issued(value)
            ):
                self.issue(
                    state,
                    Severity.ERROR if strict else Severity.WARNING,
                    "NINO_PREFIX_NOT_ISSUED",
                    f"{value[:2]!r} is not a prefix HMRC issues - check the number",
                    path,
                )
            if cand.kind == "date" and isinstance(value, str):
                try:
                    parsed = date.fromisoformat(value)
                except ValueError:
                    continue
                if parsed > self.today:
                    self.issue(
                        state,
                        Severity.ERROR,
                        "DATE_IN_FUTURE",
                        f"{value} is in the future",
                        path,
                        reviewable=True,
                    )
                elif parsed.year < 1900:
                    self.issue(
                        state,
                        Severity.ERROR,
                        "DATE_IMPLAUSIBLE",
                        f"{value} is implausibly old",
                        path,
                        reviewable=True,
                    )

    def _cross_field_rules(self, state: DocumentState, doc: dict[str, Any]) -> None:
        cfg = state.settings.validation
        trustees: list[dict[str, Any]] = doc.get("trustee_details", [])
        signatures: list[dict[str, Any]] = get_path(
            doc, "data_privacy_statement.trustee_signatures", []
        )
        sign_date = next((s.get("date") for s in signatures if s.get("date")), None)
        ref_day = date.fromisoformat(str(sign_date)) if _is_iso(sign_date) else self.today

        # People named elsewhere on the form, used to sanity-check name order.
        reference_names = {
            _norm_name(get_path(doc, "nominated_bank_account.account_holder_name")),
            *(_norm_name(s.get("name")) for s in signatures),
        } - {""}
        family_names = {
            _norm_name(p.get("surname"))
            for p in [doc.get("donor_details", {}), *trustees, doc.get("beneficiary_details", {})]
            if p
        } - {""}
        people = [("donor_details", doc.get("donor_details"))]
        people += [(f"trustee_details[{i}]", t) for i, t in enumerate(trustees)]
        people += [("beneficiary_details", doc.get("beneficiary_details"))]
        for prefix, person in people:
            if not person:
                continue
            # Completeness: a person record without its core identity fields, although the
            # template located the answer box, is worth a second look.
            for key, noun in (
                ("surname", "surname"),
                ("forenames", "forename"),
                ("date_of_birth", "date of birth"),
            ):
                path = f"{prefix}.{key}"
                if not person.get(key) and path in state.regions:
                    self.issue(
                        state,
                        Severity.WARNING,
                        "MISSING_FIELD",
                        f"No {noun} was read for this person",
                        path,
                        reviewable=True,
                    )
            sur, fore = _norm_name(person.get("surname")), _norm_name(person.get("forenames"))
            if sur and fore:
                as_written = f"{fore} {sur}"
                swapped = f"{sur} {fore}"
                other_family = family_names - {sur}
                if (swapped in reference_names and as_written not in reference_names) or (
                    fore in other_family and sur not in family_names - {sur} and fore != sur
                ):
                    self.issue(
                        state,
                        Severity.WARNING,
                        "NAME_ORDER_SUSPECTED",
                        f"surname {person.get('surname')!r} / forenames {person.get('forenames')!r}"
                        " look swapped (cross-checked against other names on the form); values "
                        "are kept exactly as written",
                        f"{prefix}.surname",
                    )

        for i, trustee in enumerate(trustees):
            prefix = f"trustee_details[{i}]"
            has_acct = trustee.get("existing_aj_bell_account")
            acct_no = trustee.get("existing_account_number")
            if has_acct is True and not acct_no:
                self.issue(
                    state,
                    Severity.WARNING,
                    "ACCOUNT_NUMBER_MISSING",
                    "existing AJ Bell account ticked but no account number given",
                    f"{prefix}.existing_account_number",
                    reviewable=True,
                )
            if has_acct is False and acct_no:
                self.issue(
                    state,
                    Severity.WARNING,
                    "ACCOUNT_NUMBER_UNEXPECTED",
                    "account number given although 'No existing account' is ticked",
                    f"{prefix}.existing_account_number",
                )
            if trustee.get("born_in_uk") is False and not trustee.get("not_born_in_uk"):
                self.issue(
                    state,
                    Severity.WARNING,
                    "NON_UK_DETAILS_MISSING",
                    "'No' ticked for UK birth/citizenship but the non-UK section is empty",
                    f"{prefix}.not_born_in_uk",
                )
            age = age_on(str(trustee.get("date_of_birth", "")), ref_day)
            if age is not None and age < cfg.trustee_min_age:
                self.issue(
                    state,
                    Severity.WARNING,
                    "TRUSTEE_UNDER_AGE",
                    f"trustee is {age} on {ref_day}; declaration requires 18+",
                    f"{prefix}.date_of_birth",
                    reviewable=True,
                )

        beneficiary = doc.get("beneficiary_details") or {}
        age = age_on(str(beneficiary.get("date_of_birth", "")), ref_day)
        if age is not None and age >= cfg.beneficiary_max_age:
            self.issue(
                state,
                Severity.INFO,
                "BENEFICIARY_ADULT",
                f"beneficiary is {age}; bare trusts are usually for under-18s",
                "beneficiary_details.date_of_birth",
            )
        if beneficiary.get("born_in_uk") is False and not beneficiary.get("not_born_in_uk"):
            self.issue(
                state,
                Severity.WARNING,
                "NON_UK_DETAILS_MISSING",
                "'No' ticked for UK birth/citizenship but the non-UK section is empty",
                "beneficiary_details.not_born_in_uk",
            )

        holder = _norm_name(get_path(doc, "nominated_bank_account.account_holder_name"))
        if holder and trustees:
            trustee_tokens = [
                {*_norm_name(t.get("surname")).split(), *_norm_name(t.get("forenames")).split()}
                for t in trustees
            ]
            if not any(set(holder.split()) <= toks for toks in trustee_tokens if toks):
                self.issue(
                    state,
                    Severity.WARNING,
                    "ACCOUNT_HOLDER_NOT_TRUSTEE",
                    f"bank account holder {holder!r} does not match any trustee (the form "
                    "requires the account to be in a trustee's name)",
                    "nominated_bank_account.account_holder_name",
                )

        donor = doc.get("donor_details") or {}
        if donor.get("deceased") is True and donor.get("permanent_residential_address"):
            self.issue(
                state,
                Severity.WARNING,
                "DECEASED_DONOR_HAS_ADDRESS",
                "donor marked deceased but an address was given (form says leave blank)",
                "donor_details.permanent_residential_address",
            )

        for i, sig in enumerate(signatures):
            path = f"data_privacy_statement.trustee_signatures[{i}]"
            if (sig.get("name") or sig.get("date")) and not sig.get("signature"):
                self.issue(
                    state,
                    Severity.WARNING,
                    "SIGNATURE_MISSING",
                    f"trustee signature block {i + 1} has a name/date but no signature",
                    f"{path}.signature",
                )
            if _is_iso(sig.get("date")) and date.fromisoformat(sig["date"]) > self.today:
                self.issue(
                    state,
                    Severity.WARNING,
                    "SIGNATURE_DATE_IN_FUTURE",
                    f"signature date {sig['date']} is in the future",
                    f"{path}.date",
                    reviewable=True,
                )
        if trustees and not signatures and state.has_section("signature_1"):
            self.issue(
                state,
                Severity.WARNING,
                "NOT_SIGNED",
                "no trustee completed the signature block",
                "data_privacy_statement",
            )

    def _confidence(self, state: DocumentState) -> None:
        threshold = state.settings.pipeline.review_confidence_threshold
        for path, cand in state.candidates.items():
            if cand.value is not None and cand.confidence < threshold:
                self.issue(
                    state,
                    Severity.INFO,
                    "LOW_CONFIDENCE",
                    f"confidence {cand.confidence:.2f} < {threshold:.2f}",
                    path,
                    reviewable=True,
                )

    @staticmethod
    def _queue_reviews(state: DocumentState) -> None:
        queue: list[str] = []
        for issue in state.issues:
            if (
                issue.reviewable
                and issue.path
                and issue.path not in state.reviewed
                and issue.path not in queue
            ):
                queue.append(issue.path)
        state.review_queue = queue


def _is_iso(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True
