"""The JSON records one module writes and others read, as typed dictionaries.

* :class:`ModelUsage`: one agent's model requests, tokens and prices (``agents/model_io.py``
  writes it into ``DocumentState.usage``; ``metrics.py`` prices it).
* :class:`RunMetrics`: a run's latency, pages, cost and review load (``metrics.run_metrics``).
* :class:`ReviewQuality`: how the review queue lined up with the real errors
  (``evaluation.compare.review_quality``, which the eval runner calls).
* :class:`RunReport`: the run report (``ExtractionResult.report()``), which the CLI writes, the
  eval runner reads and the API serves.

They are plain dictionaries at run time (``json.dumps`` writes them as they are); the types
are for mypy, and for the API's response models (``server/models.py``), which is why they come
from ``typing_extensions``: Pydantic reads a ``TypedDict`` only from there on Python 3.11.
"""

from __future__ import annotations

from typing import Any, NotRequired

from typing_extensions import TypedDict


class ModelUsage(TypedDict):
    """What one agent asked of a model in a run, at the prices of the model it asked."""

    requests: int
    cached: int  # answered from the response cache: no tokens billed
    input_tokens: int
    output_tokens: int
    billed_input_tokens: int
    billed_output_tokens: int
    model: str
    price_input_per_mtok: float | None  # USD per million tokens; None: unpriced
    price_output_per_mtok: float | None
    estimated: NotRequired[int]  # 1: tokens counted by the hand-off provider, not an API


class SlowestAgent(TypedDict):
    agent: str
    s: float


class Latency(TypedDict):
    total_s: float
    per_page_s: float | None
    pages_per_minute: float | None
    slowest_agent: SlowestAgent | None


class PageCounts(TypedDict):
    total: int
    ocr: int
    text_layer: int


class Cost(TypedDict):
    model_requests: int
    cached_requests: int
    input_tokens: int
    output_tokens: int
    usd: float | None  # None: some agent's model has no price
    usd_per_page: float | None
    priced: bool
    estimated: bool


class ReviewLoad(TypedDict):
    needs_person: bool  # the document as a whole: is a blocking issue left?
    fields_extracted: int
    fields_flagged: int
    not_flagged_rate: float | None  # the share of extracted fields with no flag
    mean_confidence: float | None
    repaired_fields: int
    flagged_paths: list[str]


class RunMetrics(TypedDict):
    latency: Latency
    pages: PageCounts
    cost: Cost
    review: ReviewLoad


class ReviewQuality(TypedDict):
    errors: int
    errors_flagged: int
    silent_errors: int  # wrong, missing or unexpected, and not flagged
    silent_error_paths: list[str]
    silent_critical_errors: int  # the silent errors in critical fields
    error_detection_rate: float
    flag_precision: float | None  # of the flags, the share on errors; None: nothing flagged
    auto_accept_accuracy: float


class RunSummary(TypedDict):
    fields_extracted: int
    issues: dict[str, int]  # by severity
    needs_human_review: bool  # a blocking issue remains (advisory ones do not count)
    blocking_issues: int
    advisory_issues: int  # warnings and errors a person should see, none of them blocking
    elapsed_s: float


class UnreadArea(TypedDict):
    path: str
    page: int
    bbox: list[float]


class TraceRef(TypedDict):
    id: str | None
    url: str | None


class RunReport(TypedDict):
    source: str  # the PDF's file name
    source_path: str | None  # relative to the project; None for a file outside it (an upload)
    template: str
    strategy: str
    summary: RunSummary
    issues: list[dict[str, Any]]  # Issue.to_dict()
    fields: list[dict[str, Any]]  # FieldCandidate.to_dict()
    unread: list[UnreadArea]
    agent_trace: list[dict[str, Any]]  # AgentMessage.to_dict()
    timings_s: dict[str, float]
    vlm_usage: dict[str, ModelUsage]
    metrics: RunMetrics
    trace: TraceRef
    config: dict[str, Any]  # the settings, as Settings.model_dump(mode="json")
