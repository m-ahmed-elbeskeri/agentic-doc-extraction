"""Field-level comparison of a predicted document against a golden document."""

from __future__ import annotations

import difflib
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from agentic_extractor.config import NormalizationConfig
from agentic_extractor.core.paths import flatten, glob_to_regex
from agentic_extractor.core.records import Kind
from agentic_extractor.core.shapes import ReviewQuality
from agentic_extractor.core.template import FormTemplate
from agentic_extractor.metrics import is_flagged
from agentic_extractor.reading.dates import norm_date
from agentic_extractor.reading.normalize import norm_country

# Kinds compared on their letters and digits alone (and a leading +): identifiers and numbers.
_IDENTIFIER_KINDS: frozenset[Kind] = frozenset(
    {"nino", "postcode", "sort_code", "account_number", "phone", "account_ref", "reference"}
)
# Country names are compared after the normaliser's aliases ("UK" is "United Kingdom"), dates
# as dates.
_NORMALIZATION = NormalizationConfig()


class Status(StrEnum):
    CORRECT = "correct"
    WRONG = "wrong"
    MISSING = "missing"  # expected but not predicted
    UNEXPECTED = "unexpected"  # predicted but not expected (hallucination / spill-over)


def field_kinds(template: FormTemplate) -> dict[str, Kind]:
    """Each output path of ``template`` and its kind: what :func:`compare_documents` needs to
    compare a field as what it is (an identifier, a country, an email address, text)."""
    return {path: spec.normalize for spec in template.fields for path in spec.path}


def canonical(kind: Kind, value: Any) -> Any:
    """Comparison form: tolerant of case/spacing/punctuation, strict on content."""
    if value is None or isinstance(value, bool):
        return value
    text = str(value).strip()
    if kind in _IDENTIFIER_KINDS:
        return re.sub(r"[^A-Za-z0-9+]", "", text).upper()
    if kind == "email":
        return text.lower()
    if kind == "country":
        named = norm_country(text, _NORMALIZATION).value
        return re.sub(r"[^a-z ]", "", str(named).lower()).strip()
    if kind == "date":
        # As a date: "01/02/1980", "1 Feb 1980" and "1980-02-01" are one date. Only a reading
        # that needs no OCR repair counts, so scoring never mends a wrong prediction.
        parsed = norm_date(text, _NORMALIZATION)
        if parsed.ok and not parsed.repairs:
            return parsed.value
    return re.sub(r"[\s.,;:]+", " ", text.casefold()).strip()


@dataclass(frozen=True, slots=True)
class FieldResult:
    path: str
    expected: Any
    predicted: Any
    status: Status
    similarity: float
    critical: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "expected": self.expected,
            "predicted": self.predicted,
            "status": self.status.value,
            "similarity": round(self.similarity, 3),
            "critical": self.critical,
        }


@dataclass(slots=True)
class CaseScore:
    fields: list[FieldResult] = field(default_factory=list)

    def _count(self, status: Status, critical_only: bool = False) -> int:
        return sum(
            1 for f in self.fields if f.status == status and (f.critical or not critical_only)
        )

    @property
    def correct(self) -> int:
        return self._count(Status.CORRECT)

    @property
    def expected_total(self) -> int:
        return sum(1 for f in self.fields if f.status != Status.UNEXPECTED)

    @property
    def predicted_total(self) -> int:
        return sum(1 for f in self.fields if f.status != Status.MISSING)

    @property
    def precision(self) -> float:
        return self.correct / self.predicted_total if self.predicted_total else 1.0

    @property
    def recall(self) -> float:
        return self.correct / self.expected_total if self.expected_total else 1.0

    @property
    def f1(self) -> float:
        p, r = self.precision, self.recall
        return 2 * p * r / (p + r) if p + r else 0.0

    @property
    def critical_accuracy(self) -> float:
        """The share of critical fields right: every critical field the golden file has or the
        output has. A value made up where the golden is blank is wrong, so it counts too."""
        crit = [f for f in self.fields if f.critical]
        return sum(f.status == Status.CORRECT for f in crit) / len(crit) if crit else 1.0

    @property
    def mean_similarity(self) -> float:
        exp = [f for f in self.fields if f.status != Status.UNEXPECTED]
        return sum(f.similarity for f in exp) / len(exp) if exp else 1.0

    def metrics(self) -> dict[str, Any]:
        return {
            "precision": round(self.precision, 4),
            "recall": round(self.recall, 4),
            "f1": round(self.f1, 4),
            "critical_accuracy": round(self.critical_accuracy, 4),
            "mean_char_similarity": round(self.mean_similarity, 4),
            "expected_fields": self.expected_total,
            "correct": self.correct,
            "wrong": self._count(Status.WRONG),
            "missing": self._count(Status.MISSING),
            "unexpected": self._count(Status.UNEXPECTED),
        }


def compare_documents(
    expected: dict[str, Any],
    predicted: dict[str, Any],
    critical_patterns: list[str] | None = None,
    *,
    kinds: Mapping[str, Kind],
) -> CaseScore:
    """Each field of either document scored against ``expected``. ``kinds`` gives a path's
    kind (see :func:`field_kinds`); a path it does not name is compared as text."""
    patterns = [glob_to_regex(p) for p in critical_patterns or []]
    exp = {p: v for p, v in flatten(expected) if v is not None}
    pred = {p: v for p, v in flatten(predicted) if v is not None}
    score = CaseScore()
    for path in sorted(exp.keys() | pred.keys()):
        e, p = exp.get(path), pred.get(path)
        critical = any(rx.match(path) for rx in patterns)
        if path not in pred:
            status, sim = Status.MISSING, 0.0
        elif path not in exp:
            status, sim = Status.UNEXPECTED, 0.0
        else:
            kind = kinds.get(path, "text")
            ce, cp = canonical(kind, e), canonical(kind, p)
            status = Status.CORRECT if ce == cp else Status.WRONG
            sim = 1.0 if ce == cp else difflib.SequenceMatcher(None, str(ce), str(cp)).ratio()
        score.fields.append(FieldResult(path, e, p, status, sim, critical))
    return score


def review_quality(fields: Iterable[FieldResult], flagged: Iterable[str]) -> ReviewQuality:
    """How well the review queue lines up with the real errors, against ground truth.

    ``fields`` are scored field results (``path`` and ``status``); ``flagged`` the paths the
    run asked a human to check. A wrong, missing or unexpected field that was not flagged is a
    *silent error*: it would be accepted without anyone looking.
    """
    flagged_set = set(flagged)
    fields = list(fields)
    marked = {f.path for f in fields if is_flagged(f.path, flagged_set)}
    errors = [f for f in fields if f.status != Status.CORRECT]
    caught = [f for f in errors if f.path in marked]
    false_alarms = [f for f in fields if f.status == Status.CORRECT and f.path in marked]
    unflagged = [f for f in fields if f.path not in marked and f.status != Status.MISSING]
    unflagged_correct = sum(1 for f in unflagged if f.status == Status.CORRECT)
    raised = len(caught) + len(false_alarms)
    return {
        "errors": len(errors),
        "errors_flagged": len(caught),
        "silent_errors": len(errors) - len(caught),
        "silent_error_paths": [f.path for f in errors if f.path not in marked],
        # Of those, the critical fields' (an identity, bank or consent value): kept at zero.
        "silent_critical_errors": sum(1 for f in errors if f.critical and f.path not in marked),
        "error_detection_rate": round(len(caught) / len(errors), 3) if errors else 1.0,
        # Of the flags, how many found an error (0.0 when every flag was a false alarm); None
        # only when nothing was flagged.
        "flag_precision": round(len(caught) / raised, 3) if raised else None,
        "auto_accept_accuracy": round(unflagged_correct / len(unflagged), 3) if unflagged else 1.0,
    }
