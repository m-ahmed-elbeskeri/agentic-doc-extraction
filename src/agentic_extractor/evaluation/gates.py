"""Holding a case to its gate: each limit a case's thresholds may set, as one row of
:data:`GATE_CHECKS`, and the field-level regression check against a baseline."""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

from agentic_extractor.evaluation.compare import CaseScore, Status
from agentic_extractor.evaluation.suite import Case, Thresholds
from agentic_extractor.metrics import not_flagged_rate

if TYPE_CHECKING:
    from agentic_extractor.evaluation.results import CaseResult

log = logging.getLogger(__name__)

Measure = Callable[["CaseResult"], float | int | None]


@dataclass(frozen=True)
class GateCheck:
    """One limit: what is measured, the limit (None: the gate sets none), which side of it
    fails, and the failure's words (``{value}`` and ``{limit}`` filled in)."""

    measure: Measure
    limit: Callable[[Thresholds], float | int | None]
    fails_when: Literal["below", "above"]
    message: str

    def failure(self, result: CaseResult, gate: Thresholds) -> str | None:
        limit, value = self.limit(gate), self.measure(result)
        if limit is None or value is None:
            return None
        failed = value < limit if self.fails_when == "below" else value > limit
        return self.message.format(value=value, limit=limit) if failed else None


GATE_CHECKS: tuple[GateCheck, ...] = (
    GateCheck(
        lambda r: r.score.f1, lambda g: g.min_f1, "below", "f1 {value:.3f} < min_f1 {limit:.3f}"
    ),
    GateCheck(
        lambda r: r.score.critical_accuracy,
        lambda g: g.min_critical_accuracy,
        "below",
        "critical_accuracy {value:.3f} < min_critical_accuracy {limit:.3f}",
    ),
    GateCheck(
        lambda r: len(r.schema_errors),
        lambda g: 0 if g.require_schema_valid else None,
        "above",
        "{value} schema error(s)",
    ),
    GateCheck(
        lambda r: r.review_quality.get("silent_errors"),
        lambda g: g.max_silent_errors,
        "above",
        "silent_errors {value} > max_silent_errors {limit}",
    ),
    GateCheck(
        lambda r: r.review_quality.get("silent_critical_errors"),
        lambda g: g.max_silent_critical,
        "above",
        "silent errors in critical fields {value} > max_silent_critical {limit}",
    ),
    GateCheck(
        lambda r: not_flagged_rate(r.ops.get("review") or {}),
        lambda g: g.min_not_flagged,
        "below",
        "fields not flagged {value:.3f} < min_not_flagged {limit:.2f}",
    ),
)


def apply_gates(result: CaseResult, case: Case, strategy: str, profile_gate: str | None) -> None:
    """Hold the case to its gate for the profile (``profile.gate``), else for the strategy.

    A case without that gate is not gated: it does not pass (the run's verdict is NOT GATED and
    the eval exits 1), so a run is never shown as passing a gate it was not held to.
    """
    result.gate, result.thresholds = None, None
    found = case.gate_for(profile_gate, strategy)
    if found is None:
        log.warning("case %s has no gate %r: not gated", case.id, profile_gate or strategy)
        return
    result.gate, gate = found
    result.thresholds = gate
    for check in GATE_CHECKS:
        if (failure := check.failure(result, gate)) is not None:
            result.failures.append(failure)


def regressions(score: CaseScore, baseline: dict[str, str]) -> list[str]:
    """Fields the baseline got right that this run does not."""
    return [
        f"{f.path}: was correct in baseline, now {f.status.value}"
        for f in score.fields
        if baseline.get(f.path) == Status.CORRECT.value and f.status != Status.CORRECT
    ]
