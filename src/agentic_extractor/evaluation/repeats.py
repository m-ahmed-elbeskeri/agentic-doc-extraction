"""A case run several times: what its repeats add up to, and which one the case shows."""

from __future__ import annotations

import copy
from typing import TYPE_CHECKING, Any

from agentic_extractor.metrics import not_flagged_rate

if TYPE_CHECKING:  # the results import this module to sum their repeats
    from agentic_extractor.evaluation.results import CaseResult


def _spread(values: list[float | int | None]) -> dict[str, float] | None:
    """Mean, min and max of the values a repeat had (None: no repeat had one)."""
    present = [float(v) for v in values if v is not None]
    if not present:
        return None
    return {
        "mean": round(sum(present) / len(present), 4),
        "min": round(min(present), 4),
        "max": round(max(present), 4),
    }


def repeat_summary(runs: list[CaseResult]) -> dict[str, Any]:
    """What a case's repeats add up to: each figure's mean, min and max; ``all_critical_right``,
    the number of repeats with every critical field right; ``identical``, whether every repeat
    gave the same output and figures (as offline and the hand-off replays always do)."""
    review = [(r.ops or {}).get("review") or {} for r in runs]
    cost = [(r.ops or {}).get("cost") or {} for r in runs]
    first = runs[0]
    return {
        "f1": _spread([r.score.f1 for r in runs]),
        "critical_accuracy": _spread([r.score.critical_accuracy for r in runs]),
        "silent_errors": _spread([r.review_quality.get("silent_errors") for r in runs]),
        "silent_critical_errors": _spread(
            [r.review_quality.get("silent_critical_errors") for r in runs]
        ),
        "not_flagged": _spread([not_flagged_rate(v) for v in review]),
        "usd": _spread([c.get("usd") for c in cost]),
        "elapsed_s": _spread([r.elapsed_s for r in runs]),
        "all_critical_right": sum(1 for r in runs if r.score.critical_accuracy == 1.0),
        "passed": sum(1 for r in runs if r.passed),
        "identical": all(
            r.output == first.output and r.score.metrics() == first.score.metrics() for r in runs
        ),
    }


def one_of_repeats(runs: list[CaseResult]) -> CaseResult:
    """The result a case's repeats are shown as: the worst repeat by F1 (then by critical
    accuracy, then by silent errors; the first of equals), carrying every repeat. It passes
    only if every repeat passed: its failures are each failing repeat's, named by number."""
    if len(runs) == 1:
        return runs[0]

    def badness(item: tuple[int, CaseResult]) -> tuple[float, float, int, int]:
        number, r = item
        silent = r.review_quality.get("silent_errors") or 0
        return (r.score.f1, r.score.critical_accuracy, -silent, number)

    number, shown = min(enumerate(runs, 1), key=badness)
    combined = copy.copy(shown)
    combined.repeat_results = runs
    combined.shown_repeat = number
    combined.failures = [f"repeat {i}: {f}" for i, r in enumerate(runs, 1) for f in r.failures]
    combined.regressions = [
        f"repeat {i}: {g}" for i, r in enumerate(runs, 1) for g in r.regressions
    ]
    return combined
