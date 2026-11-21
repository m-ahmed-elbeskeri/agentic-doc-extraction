"""Field-level comparison of a predicted document against a golden document."""

from __future__ import annotations

import difflib
import re
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from agentic_extractor.paths import flatten

_COUNTRY_ALIASES = {
    "uk": "united kingdom",
    "gb": "united kingdom",
    "great britain": "united kingdom",
    "england": "united kingdom",
    "usa": "united states",
    "us": "united states",
}
_ALNUM_FIELDS = {
    "national_insurance_number",
    "postcode",
    "sort_code",
    "account_number",
    "telephone_number",
    "existing_account_number",
    "HMRC_unique_reference_number",
    "id_number",
    "passport_number",
}
_COUNTRY_FIELDS = {
    "country",
    "country_of_residence",
    "country_of_nationality",
    "country_of_birth",
    "nationality",
    "primary_residence",
    "secondary_residence",
    "primary_citizenship",
    "secondary_citizenship",
    "country_of_citizenship",
    "second_country_of_citizenship",
}


class Status(StrEnum):
    CORRECT = "correct"
    WRONG = "wrong"
    MISSING = "missing"  # expected but not predicted
    UNEXPECTED = "unexpected"  # predicted but not expected (hallucination / spill-over)


def canonical(path: str, value: Any) -> Any:
    """Comparison form: tolerant of case/spacing/punctuation, strict on content."""
    if value is None or isinstance(value, bool):
        return value
    leaf = path.rsplit(".", 1)[-1]
    text = str(value).strip()
    if leaf in _ALNUM_FIELDS:
        return re.sub(r"[^A-Za-z0-9+]", "", text).upper()
    if leaf in {"email_address"}:
        return text.lower()
    if leaf in _COUNTRY_FIELDS:
        low = re.sub(r"[^a-z ]", "", text.lower()).strip()
        return _COUNTRY_ALIASES.get(low, low)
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
        crit = [f for f in self.fields if f.critical and f.status != Status.UNEXPECTED]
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


def glob_to_regex(pattern: str) -> re.Pattern[str]:
    """``*`` matches within one path segment; ``[*]`` matches any list index."""
    rx = re.escape(pattern).replace(r"\[\*\]", r"\[\d+\]").replace(r"\*", r"[^.\[\]]*")
    return re.compile(rf"^{rx}$")


def compare_documents(
    expected: dict[str, Any], predicted: dict[str, Any], critical_patterns: list[str] | None = None
) -> CaseScore:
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
            ce, cp = canonical(path, e), canonical(path, p)
            status = Status.CORRECT if ce == cp else Status.WRONG
            sim = 1.0 if ce == cp else difflib.SequenceMatcher(None, str(ce), str(cp)).ratio()
        score.fields.append(FieldResult(path, e, p, status, sim, critical))
    return score
