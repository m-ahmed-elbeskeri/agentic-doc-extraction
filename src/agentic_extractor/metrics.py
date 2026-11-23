"""Operational metrics for one extraction run: latency, cost, throughput and review load.

These answer the questions an operator asks before adopting the tool. How long does a
document take? What does it cost? How many fields can be accepted without a human looking,
and does the document need one at all?
The quality side (is the review queue catching the real errors?) needs ground truth and lives
in the evaluation (``evaluation.compare.review_quality``).
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from typing import TYPE_CHECKING, Any

from agentic_extractor.core.shapes import Cost, ModelUsage, RunMetrics

if TYPE_CHECKING:
    from agentic_extractor.core.state import DocumentState


def flagged_paths(state: DocumentState) -> list[str]:
    """Paths a person is asked to look at (any issue that `needs_person`). A path may be a
    section or record ("trustee_details[0]"); see :func:`is_flagged`."""
    return sorted({i.path for i in state.issues if i.path and i.needs_person})


def is_flagged(path: str, flagged: Collection[str]) -> bool:
    """Whether a field is flagged: itself, or a section or record it belongs to (a failed
    request for a whole section flags every field in it)."""
    return path in flagged or any(path.startswith((f"{f}.", f"{f}[")) for f in flagged)


def run_metrics(state: DocumentState, elapsed_s: float) -> RunMetrics:
    pages = len(state.pages)
    ocr_pages = sum(1 for p in state.pages if not p.has_text_layer)
    extracted = {p: c for p, c in state.candidates.items() if c.value is not None}
    flagged = flagged_paths(state)
    flagged_extracted = [p for p in extracted if is_flagged(p, flagged)]
    timings = {k: v for k, v in state.timings.items() if v > 0}
    slowest = max(timings.items(), key=lambda kv: kv[1]) if timings else None
    return {
        "latency": {
            "total_s": round(elapsed_s, 2),
            "per_page_s": round(elapsed_s / pages, 2) if pages else None,
            "pages_per_minute": round(60 * pages / elapsed_s, 1) if elapsed_s > 0 else None,
            "slowest_agent": {"agent": slowest[0], "s": round(slowest[1], 2)} if slowest else None,
        },
        "pages": {"total": pages, "ocr": ocr_pages, "text_layer": pages - ocr_pages},
        "cost": _cost(state.usage, pages),
        "review": {
            # The document as a whole: does a person have to look at it at all? (A blocking
            # issue left, as the run report's needs_human_review; advisory ones do not count.)
            "needs_person": any(i.blocks(state.form.advisory_codes) for i in state.issues),
            "fields_extracted": len(extracted),
            "fields_flagged": len(flagged_extracted),
            "not_flagged_rate": round(1 - len(flagged_extracted) / len(extracted), 3)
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


# The share of fields left unflagged was saved as "straight_through_rate" before it was named
# for what it is; runs saved then are read with either key.
OLD_NOT_FLAGGED_KEY = "straight_through_rate"


def not_flagged_rate(review: Mapping[str, Any]) -> float | None:
    """The share of extracted fields not flagged, from a run's ``review`` metrics."""
    rate = review.get("not_flagged_rate", review.get(OLD_NOT_FLAGGED_KEY))
    return None if rate is None else float(rate)


def upgrade_review_keys(data: Any) -> Any:
    """``data`` (a saved run, a case report) with every old ``straight_through_rate`` key
    renamed ``not_flagged_rate``, so an old file is served as a new one is written."""
    if isinstance(data, dict):
        return {
            ("not_flagged_rate" if k == OLD_NOT_FLAGGED_KEY else k): upgrade_review_keys(v)
            for k, v in data.items()
        }
    if isinstance(data, list):
        return [upgrade_review_keys(v) for v in data]
    return data


def _cost(usage: Mapping[str, ModelUsage], pages: int) -> Cost:
    """Model requests, tokens and their price, each agent's at the prices of the model it
    asked (recorded with its usage). Cache hits cost nothing.

    A run is priced only if every agent that made a request has prices; unpriced, ``usd`` is
    None. Token counts from the hand-off provider are estimates, which ``estimated`` says.
    """
    asked = [u for u in usage.values() if u["requests"]]
    requests = sum(u["requests"] for u in usage.values())
    priced = all(
        u.get("price_input_per_mtok") is not None and u.get("price_output_per_mtok") is not None
        for u in asked
    )
    usd: float | None = None
    if requests == 0:
        usd = 0.0
    elif priced:
        usd = sum(_usd(u) for u in asked)
    return {
        "model_requests": requests,
        "cached_requests": sum(u["cached"] for u in usage.values()),
        "input_tokens": sum(u["input_tokens"] for u in usage.values()),
        "output_tokens": sum(u["output_tokens"] for u in usage.values()),
        "usd": round(usd, 4) if usd is not None else None,
        "usd_per_page": round(usd / pages, 4) if usd is not None and pages else None,
        "priced": priced,
        "estimated": any(u.get("estimated") for u in usage.values()),
    }


def _usd(usage: ModelUsage) -> float:
    """An agent's cost; called only when both its prices are known."""
    price_in, price_out = usage["price_input_per_mtok"], usage["price_output_per_mtok"]
    assert price_in is not None and price_out is not None
    tokens_in = usage.get("billed_input_tokens", usage["input_tokens"])
    tokens_out = usage.get("billed_output_tokens", usage["output_tokens"])
    return (tokens_in * price_in + tokens_out * price_out) / 1e6
