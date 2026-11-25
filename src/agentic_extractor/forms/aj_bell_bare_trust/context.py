"""What this form's rules share: the document, its settings and the facts several rules use."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date
from typing import Any

from agentic_extractor.core.field_paths import get_path
from agentic_extractor.forms.aj_bell_bare_trust.settings import BareTrustSettings

Record = dict[str, Any]


@dataclass(frozen=True, slots=True)
class RuleContext:
    """The document and the facts about it that several rules share."""

    doc: Record
    settings: BareTrustSettings
    today: date
    reference_day: date  # ages are judged on the signature date, else today
    located: frozenset[str]  # paths whose answer box the template found on the page
    signature_section_found: bool
    reference_names: frozenset[str]  # names written elsewhere: account holder, signatories
    family_names: frozenset[str]  # every person's surname

    @classmethod
    def build(
        cls,
        doc: Record,
        settings: BareTrustSettings,
        today: date,
        *,
        located: frozenset[str] = frozenset(),
        signature_section_found: bool = False,
    ) -> RuleContext:
        signatures: list[Record] = get_path(doc, "data_privacy_statement.trustee_signatures", [])
        sign_date = next((s.get("date") for s in signatures if s.get("date")), None)
        people = [doc.get("donor_details", {}), *doc.get("trustee_details", [])]
        people.append(doc.get("beneficiary_details", {}))
        return cls(
            doc=doc,
            settings=settings,
            today=today,
            reference_day=date.fromisoformat(str(sign_date)) if is_iso_date(sign_date) else today,
            located=located,
            signature_section_found=signature_section_found,
            reference_names=frozenset(
                {
                    norm_name(get_path(doc, "nominated_bank_account.account_holder_name")),
                    *(norm_name(s.get("name")) for s in signatures),
                }
                - {""}
            ),
            family_names=frozenset({norm_name(p.get("surname")) for p in people if p} - {""}),
        )

    @property
    def trustees(self) -> list[Record]:
        trustees: list[Record] = self.doc.get("trustee_details", [])
        return trustees

    @property
    def signatures(self) -> list[Record]:
        signatures: list[Record] = get_path(
            self.doc, "data_privacy_statement.trustee_signatures", []
        )
        return signatures

    def people(self) -> Iterator[tuple[str, Record]]:
        """``(path prefix, record)`` of every person on the form that has any field."""
        records = [("donor_details", self.doc.get("donor_details"))]
        records += [(f"trustee_details[{i}]", t) for i, t in enumerate(self.trustees)]
        records += [("beneficiary_details", self.doc.get("beneficiary_details"))]
        yield from ((prefix, record) for prefix, record in records if record)


def age_on(dob: str, on: date) -> int | None:
    """Whole years from ``dob`` (ISO date) to ``on``; None if ``dob`` is not a date."""
    try:
        born = date.fromisoformat(dob)
    except ValueError:
        return None
    return on.year - born.year - ((on.month, on.day) < (born.month, born.day))


def norm_name(text: Any) -> str:
    """Lower-case words only, so 'DOE,  Jane' and 'doe jane' compare equal."""
    return " ".join(re.findall(r"[a-z]+", str(text or "").lower()))


def is_iso_date(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True
