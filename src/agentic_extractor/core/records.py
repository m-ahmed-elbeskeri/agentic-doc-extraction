"""Core value objects shared by every agent.

Coordinates are always *normalised* to the page (0..1 on both axes, origin top-left) so
rules written against one rendering DPI work at any other.
"""

from __future__ import annotations

import time
from collections.abc import Iterable
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, TypeAlias

import numpy as np
import numpy.typing as npt

RGBImage = npt.NDArray[np.uint8]


@dataclass(frozen=True, slots=True)
class BBox:
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2

    @property
    def width(self) -> float:
        return self.x1 - self.x0

    @property
    def height(self) -> float:
        return self.y1 - self.y0

    def contains_center_of(self, other: BBox) -> bool:
        return self.x0 <= other.cx <= self.x1 and self.y0 <= other.cy <= self.y1

    def to_pixels(self, width: int, height: int) -> tuple[int, int, int, int]:
        """Clamp and convert to integer pixel coordinates (x0, y0, x1, y1)."""
        x0 = max(0, min(width, round(self.x0 * width)))
        x1 = max(0, min(width, round(self.x1 * width)))
        y0 = max(0, min(height, round(self.y0 * height)))
        y1 = max(0, min(height, round(self.y1 * height)))
        return x0, y0, x1, y1

    def as_list(self) -> list[float]:
        return [round(self.x0, 4), round(self.y0, 4), round(self.x1, 4), round(self.y1, 4)]


class TextSource(StrEnum):
    TEXT_LAYER = "text_layer"
    OCR = "ocr"


@dataclass(frozen=True, slots=True)
class TextLine:
    """One line of text with its page position and recognition confidence."""

    text: str
    bbox: BBox
    confidence: float
    page: int
    source: TextSource

    @property
    def squashed(self) -> str:
        """Lower-case alphanumerics only - robust to OCR spacing/punctuation noise."""
        return squash(self.text)


def squash(text: str) -> str:
    return "".join(ch for ch in text.lower() if ch.isalnum())


@dataclass(slots=True)
class Page:
    number: int  # 1-based
    image: RGBImage
    lines: list[TextLine] = field(default_factory=list)
    has_text_layer: bool = False
    section_spans: list[tuple[str, float, float]] = field(default_factory=list)

    @property
    def height_px(self) -> int:
        return int(self.image.shape[0])

    @property
    def width_px(self) -> int:
        return int(self.image.shape[1])


# The normaliser a field's value goes through (see normalize.NORMALIZERS, which must match).
# A field's kind: the name of one registered in reading/kinds.py (the built-ins: text,
# free_text, name, reference, username, account_ref, nino, postcode, country, phone, email,
# address, account_number, sort_code, bool, date; a form may add its own).
Kind = str


class CandidateFlag(StrEnum):
    """What an agent records about a candidate for itself or a later run to act on. Notes are
    the field's history for people; decisions read these flags, never a note's wording."""

    REPAIRED_IDENTITY = "repaired_identity"  # a repair a person must check (VALUE_REPAIRED)
    AMBIGUOUS_DATE = "ambiguous_date"  # a repaired date that reads more than one way


class Severity(StrEnum):
    ERROR = "error"
    WARNING = "warning"
    INFO = "info"


class IssueCode(StrEnum):
    """The issues any form's agents and rules can raise. The value is what reports and the web
    app show. A form's own rules may raise codes of its own as well (``FormContract.codes``).
    What each means is in :data:`MEANING`."""

    TEMPLATE_MISMATCH = "TEMPLATE_MISMATCH"
    BOTH_BOXES_TICKED = "BOTH_BOXES_TICKED"
    TITLE_AMBIGUOUS = "TITLE_AMBIGUOUS"
    INVALID_FORMAT = "INVALID_FORMAT"
    DATE_AMBIGUOUS = "DATE_AMBIGUOUS"
    OCR_DISAGREES = "OCR_DISAGREES"
    LOW_CONFIDENCE = "LOW_CONFIDENCE"
    SCHEMA_VIOLATION = "SCHEMA_VIOLATION"
    DOMAIN_VALIDATION = "DOMAIN_VALIDATION"
    DATE_IN_FUTURE = "DATE_IN_FUTURE"
    DATE_IMPLAUSIBLE = "DATE_IMPLAUSIBLE"
    MISSING_FIELD = "MISSING_FIELD"
    NAME_ORDER_SUSPECTED = "NAME_ORDER_SUSPECTED"
    NAME_RECONCILED = "NAME_RECONCILED"
    SIGNATURE_MISSING = "SIGNATURE_MISSING"
    NOT_SIGNED = "NOT_SIGNED"
    VLM_FAILED = "VLM_FAILED"
    VLM_REVIEW_FAILED = "VLM_REVIEW_FAILED"
    VLM_ESCALATION_FAILED = "VLM_ESCALATION_FAILED"
    REVIEW_DISAGREES = "REVIEW_DISAGREES"
    NOT_REVIEWED = "NOT_REVIEWED"
    QUARANTINED = "QUARANTINED"
    VALUE_REPAIRED = "VALUE_REPAIRED"
    GLYPH_AMBIGUOUS = "GLYPH_AMBIGUOUS"
    CONFIDENCE_MISSING = "CONFIDENCE_MISSING"


# What each code means, in words with no values in them. The run report shows an issue's own
# message, which may quote what was read; a model reviewing the field is shown only these, so
# no reading but the one it is asked about can lead it.
MEANING: dict[str, str] = {  # IssueCode -> meaning (a code is a str)
    IssueCode.TEMPLATE_MISMATCH: "the pages do not look like this form's template",
    IssueCode.BOTH_BOXES_TICKED: "a yes/no question has both boxes ticked",
    IssueCode.TITLE_AMBIGUOUS: "the title options could not be told apart",
    IssueCode.INVALID_FORMAT: "a value does not fit its format (date, NI number, sort code, ...)",
    IssueCode.DATE_AMBIGUOUS: "a repaired date reads as more than one valid date",
    IssueCode.OCR_DISAGREES: "a second OCR read of the answer differs",
    IssueCode.LOW_CONFIDENCE: "a value was read with low confidence",
    IssueCode.SCHEMA_VIOLATION: "the document breaks the output JSON Schema",
    IssueCode.DOMAIN_VALIDATION: "the typed domain model rejects a value",
    IssueCode.DATE_IN_FUTURE: "a date is in the future",
    IssueCode.DATE_IMPLAUSIBLE: "a date is implausibly far in the past",
    IssueCode.MISSING_FIELD: "a required answer is blank",
    IssueCode.NAME_ORDER_SUSPECTED: "first and last names look swapped",
    IssueCode.NAME_RECONCILED: "a name was repaired to agree with the form elsewhere",
    IssueCode.SIGNATURE_MISSING: "a signature box is empty",
    IssueCode.NOT_SIGNED: "nobody signed the declaration",
    IssueCode.VLM_FAILED: "a model extraction request failed",
    IssueCode.VLM_REVIEW_FAILED: "a review request failed",
    IssueCode.VLM_ESCALATION_FAILED: "an escalation request failed",
    IssueCode.REVIEW_DISAGREES: "an unsure reviewer disagrees with a value that passed every check",
    IssueCode.NOT_REVIEWED: "a flagged field got no review answer",
    IssueCode.QUARANTINED: "a value was left out of the output because it breaks the schema",
    IssueCode.VALUE_REPAIRED: "a value was repaired from what was read",
    IssueCode.GLYPH_AMBIGUOUS: "a critical identifier has a letter among digits, or a digit "
    "among letters, that may be its look-alike (O and 0, I or l and 1, S and 5, B and 8, Z and 2)",
    IssueCode.CONFIDENCE_MISSING: "a model read a value without saying how sure it is",
}


# Issues a person should see, but that do not stop a document going through on its own: the
# value is recorded as written and nothing suggests it was misread (the names look swapped on
# the form itself). A form adds its own (FormContract.advisory). Every other warning or error
# blocks: a value that may be misread, a check a person must make, a form not complete.
ADVISORY: frozenset[str] = frozenset({IssueCode.NAME_ORDER_SUSPECTED})


# An issue's code: an IssueCode, or one a form declares for its own rules (a StrEnum in its
# package, see FormContract.codes). Reports and the web app see only the value. Any StrEnum
# member, and nothing else: mypy refuses a bare string ("MISSING_FIELD"), so every code has a
# declared home and a meaning. Forms are open-ended (plug-ins add codes), so no narrower type
# can list them; FormContract checks at registration that a form's codes do not reuse a generic
# one.
AnyCode: TypeAlias = StrEnum


def count_by_severity(issues: Iterable[Issue]) -> dict[str, int]:
    """How many issues of each severity: {"error": n, "warning": n, "info": n}."""
    counts = dict.fromkeys((s.value for s in Severity), 0)
    for issue in issues:
        counts[issue.severity.value] += 1
    return counts


# Doubts about how a field was *read*, which a confident model reading settles: they are
# withdrawn when the field is reviewed (`DocumentState.settle_reviewed`), and the agents that
# raise them again each round (the normaliser's DATE_AMBIGUOUS, the reconciler's
# NAME_RECONCILED) skip a field already settled. Doubts about the value itself (formats,
# business rules, confidence) are raised again by the agents that re-check after every round.
SETTLED_BY_REVIEW = frozenset(
    {
        IssueCode.OCR_DISAGREES,
        IssueCode.BOTH_BOXES_TICKED,
        IssueCode.TITLE_AMBIGUOUS,
        IssueCode.NAME_RECONCILED,
        IssueCode.DATE_AMBIGUOUS,
    }
)


@dataclass(frozen=True, slots=True)
class Issue:
    severity: Severity
    code: AnyCode
    message: str
    path: str | None = None
    agent: str = ""
    reviewable: bool = False  # True -> a VLM reviewer may be able to resolve it

    @property
    def needs_person(self) -> bool:
        """Whether this issue asks a person to look at its field: every error and warning.
        Info notes are context only. The eval's flagged fields (and so its silent-error count)
        use this one rule."""
        return self.severity in (Severity.ERROR, Severity.WARNING)

    def blocks(self, advisory: frozenset[str]) -> bool:
        """Whether this issue stops the document going through without a person: one that
        needs a person, unless its code is advisory (``ADVISORY``, or the form's own)."""
        return self.needs_person and str(self.code) not in advisory

    def to_dict(self) -> dict[str, Any]:
        return {
            "severity": self.severity.value,
            "code": self.code,
            "message": self.message,
            "path": self.path,
            "agent": self.agent,
        }


@dataclass(slots=True)
class FieldCandidate:
    """A proposed value for one output path, with provenance."""

    path: str
    value: Any
    confidence: float
    source: str  # which agent/strategy proposed it
    raw: str | None = None
    page: int | None = None
    bbox: BBox | None = None
    notes: list[str] = field(default_factory=list)
    kind: Kind = "text"  # the normaliser its value goes through
    repairs: int = 0  # OCR repairs and reconciliations applied (notes also hold evidence)
    # The value (repr) the normaliser already lowered the confidence of for being invalid, so
    # running it again after a review round does not lower it again. Not part of the report.
    penalised_invalid: str | None = None
    # Decisions an agent took about the value that later runs act on (not part of the report;
    # its notes say the same for people).
    flags: set[CandidateFlag] = field(default_factory=set)

    def to_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "value": self.value,
            "raw": self.raw,
            "confidence": round(self.confidence, 3),
            "source": self.source,
            "page": self.page,
            "bbox": self.bbox.as_list() if self.bbox else None,
            "kind": self.kind,
            "notes": self.notes,
            "repairs": self.repairs,
        }


NEXT_AGENT = "(next)"  # a message's recipient until the orchestrator names the next agent


@dataclass(frozen=True, slots=True)
class AgentMessage:
    """Inter-agent message, recorded on the blackboard for full traceability."""

    sender: str
    recipient: str
    kind: str
    summary: str
    payload: dict[str, Any] = field(default_factory=dict)
    ts: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "sender": self.sender,
            "recipient": self.recipient,
            "kind": self.kind,
            "summary": self.summary,
            "payload": self.payload,
        }
