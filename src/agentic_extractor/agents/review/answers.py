"""What a model's review answer is, and what it does to a field: pure rules, no I/O."""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

MAX_REVIEW_CONFIDENCE = 0.95  # a model's answer never counts as certain


@dataclass(frozen=True, slots=True)
class ReviewAnswer:
    """One field's answer, checked: whatever a model (or a hand-written answer file) returns."""

    path: str
    value: str | None
    confidence: float
    reason: str

    @classmethod
    def parse(cls, item: object) -> ReviewAnswer | None:
        if not isinstance(item, dict) or not isinstance(item.get("path"), str):
            return None
        try:
            confidence = float(item.get("confidence") or 0.0)
        except (TypeError, ValueError):
            confidence = 0.0
        if not math.isfinite(confidence):  # NaN would pass every comparison as "not low"
            confidence = 0.0
        value = item.get("value")
        return cls(
            item["path"],
            None if value is None else str(value),
            min(max(confidence, 0.0), 1.0),
            str(item.get("reason") or ""),
        )


def parse_answers(data: dict[str, Any], shown: list[str]) -> list[ReviewAnswer]:
    """One answer per field that was shown: the most confident, if a model answered twice.
    Anything malformed, or about a field that was not shown, is ignored."""
    best: dict[str, ReviewAnswer] = {}
    for item in data.get("reviews") or []:
        answer = ReviewAnswer.parse(item)
        if answer is None or answer.path not in shown:
            continue
        if answer.path not in best or answer.confidence > best[answer.path].confidence:
            best[answer.path] = answer
    return [best[path] for path in shown if path in best]


class Verdict(StrEnum):
    SKIP = "skip"  # nothing there, and the model saw nothing
    CONFIRM = "confirm"  # the model read the same value
    KEEP = "keep"  # the model's reading is not sure enough to change the value
    REPLACE = "replace"  # the model's reading wins


@dataclass(frozen=True, slots=True)
class Decision:
    verdict: Verdict
    why: str = ""  # for KEEP: why the value stands


def decide(
    old: Any,
    new: Any,
    *,
    exists: bool,
    confidence: float,
    sure_at: float,
    override_at: float,
    disputed: bool,
    valid: bool = True,
) -> Decision:
    """What a review answer does to a field.

    ``old`` and ``new`` are normalised values; ``valid`` is whether ``new`` passed its format.

    * Erasing a value, or replacing it with one that is not a valid value of its kind, needs a
      sure answer (``sure_at``, the review threshold): an unsure "blank" would otherwise turn a
      value into a gap that no check flags.
    * A value that passed every other check was sent only for low confidence; replacing it
      needs a model at least ``override_at`` sure, since a weaker model misreading the crop
      would otherwise turn a right answer into a wrong one. ``disputed`` is whether any other
      check doubts the current value.
    """
    if not exists:
        return Decision(Verdict.SKIP if new is None else Verdict.REPLACE)
    if new == old:
        return Decision(Verdict.CONFIRM)
    if old is not None and confidence < sure_at:
        if new is None:
            return Decision(Verdict.KEEP, "an unsure reading cannot erase a value")
        if not valid:
            return Decision(Verdict.KEEP, "an unsure reading that is not valid cannot replace it")
    if old is not None and confidence < override_at and not disputed:
        return Decision(Verdict.KEEP, f"below the {override_at:.2f} needed to override it")
    return Decision(Verdict.REPLACE)


def review_schema(paths: list[str]) -> dict[str, Any]:
    """Structured output of a review: one answer per field, for the given paths only."""
    return {
        "type": "object",
        "properties": {
            "reviews": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "path": {"type": "string", "enum": paths or [""]},
                        "value": {"type": ["string", "null"]},
                        "confidence": {"type": "number"},
                        "reason": {"type": "string"},
                    },
                    "required": ["path", "value", "confidence", "reason"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["reviews"],
        "additionalProperties": False,
    }
