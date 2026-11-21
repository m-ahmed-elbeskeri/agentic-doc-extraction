"""Operational metrics for one extraction run: latency, cost, throughput and review load.

These answer the questions an operator asks before adopting the tool. How long does a
document take? What does it cost? How many fields can be accepted without a human looking?
The quality side (is the review queue catching the real errors?) needs ground truth and lives
in :func:`review_quality`, which the eval runner calls.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import TYPE_CHECKING, Any

from agentic_extractor.types import Severity

if TYPE_CHECKING:
    from agentic_extractor.state import DocumentState

# A field counts as flagged for a human if it carries any of these.
_FLAG_SEVERITIES = {Severity.ERROR, Severity.WARNING}
_FLAG_CODES = {"LOW_CONFIDENCE"}


def flagged_paths(state: DocumentState) -> list[str]:
    """Output paths a reviewer is asked to look at (errors, warnings, low confidence)."""
    paths = {
        i.path
        for i in state.issues
        if i.path and (i.severity in _FLAG_SEVERITIES or i.code in _FLAG_CODES)
    }
    return sorted(paths)


def run_metrics(state: DocumentState, elapsed_s: float) -> dict[str, Any]:
    pages = len(state.pages)
    ocr_pages = sum(1 for p in state.pages if not p.has_text_layer)
    extracted = {p: c for p, c in state.candidates.items() if c.value is not None}
    flagged = flagged_paths(state)
    flagged_extracted = [p for p in flagged if p in extracted]
    timings = {k: v for k, v in state.timings.items() if v > 0}
    slowest = max(timings.items(), key=lambda kv: kv[1]) if timings else None

    vlm = state.settings.vlm
    usage = state.usage.values()
    requests = sum(u["requests"] for u in usage)
    cached = sum(u["cached"] for u in usage)
    tokens_in = sum(u["input_tokens"] for u in usage)
    tokens_out = sum(u["output_tokens"] for u in usage)

    def prices(agent: str) -> tuple[float | None, float | None]:
        """The escalation agent's model has its own prices; every other agent uses vlm.price_*.
        By agent, not by model name: providers report names like `handoff:claude-opus-5-5`."""
        if agent == "vlm_escalation":
            return vlm.escalate_price_input_per_mtok, vlm.escalate_price_output_per_mtok
        return vlm.price_input_per_mtok, vlm.price_output_per_mtok

    by_agent = state.usage.items()
    priced = all(None not in prices(a) for a, u in by_agent if u["requests"]) and (
        vlm.price_input_per_mtok is not None and vlm.price_output_per_mtok is not None
    )
    usd: float | None = None
    if requests == 0:
        usd = 0.0
    elif priced:
        usd = sum(
            (
                u.get("billed_input_tokens", u["input_tokens"]) * (prices(a)[0] or 0)
                + u.get("billed_output_tokens", u["output_tokens"]) * (prices(a)[1] or 0)
            )
            / 1e6
            for a, u in by_agent
        )

    return {
        "latency": {
            "total_s": round(elapsed_s, 2),
            "per_page_s": round(elapsed_s / pages, 2) if pages else None,
            "pages_per_minute": round(60 * pages / elapsed_s, 1) if elapsed_s > 0 else None,
            "slowest_agent": {"agent": slowest[0], "s": round(slowest[1], 2)} if slowest else None,
        },
        "pages": {"total": pages, "ocr": ocr_pages, "text_layer": pages - ocr_pages},
        "cost": {
            "model_requests": requests,
            "cached_requests": cached,
            "input_tokens": tokens_in,
            "output_tokens": tokens_out,
            "usd": round(usd, 4) if usd is not None else None,
            "usd_per_page": round(usd / pages, 4) if usd is not None and pages else None,
            "priced": priced or requests == 0,
            # Token counts estimated rather than reported by an API (the hand-off provider).
            "estimated": any(u.get("estimated") for u in usage),
        },
        "review": {
            "fields_extracted": len(extracted),
            "fields_flagged": len(flagged_extracted),
            "straight_through_rate": round(1 - len(flagged_extracted) / len(extracted), 3)
            if extracted
            else None,
            "mean_confidence": round(
                sum(c.confidence for c in extracted.values()) / len(extracted), 3
            )
            if extracted
            else None,
            "repaired_fields": sum(1 for c in extracted.values() if c.repairs),
            "flagged_paths": flagged,
        },
    }


def review_quality(fields: Iterable[Any], flagged: Iterable[str]) -> dict[str, Any]:
    """How well the review queue lines up with the real errors, against ground truth.

    ``fields`` are scored field results (``path`` and ``status``); ``flagged`` the paths the
    run asked a human to check. A wrong, missing or unexpected field that was not flagged is a
    *silent error*: it would be accepted without anyone looking.
    """
    flagged_set = set(flagged)
    fields = list(fields)
    errors = [f for f in fields if f.status.value != "correct"]
    caught = [f for f in errors if f.path in flagged_set]
    false_alarms = [f for f in fields if f.status.value == "correct" and f.path in flagged_set]
    unflagged = [f for f in fields if f.path not in flagged_set and f.status.value != "missing"]
    unflagged_correct = sum(1 for f in unflagged if f.status.value == "correct")
    raised = len(caught) + len(false_alarms)
    return {
        "errors": len(errors),
        "errors_flagged": len(caught),
        "silent_errors": len(errors) - len(caught),
        "silent_error_paths": [f.path for f in errors if f.path not in flagged_set],
        "error_detection_rate": round(len(caught) / len(errors), 3) if errors else 1.0,
        "flag_precision": round(len(caught) / raised, 3) if raised else 1.0,
        "auto_accept_accuracy": round(unflagged_correct / len(unflagged), 3) if unflagged else 1.0,
    }
