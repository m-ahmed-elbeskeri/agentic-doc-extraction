"""The review agents: a model re-reads the fields the checks flagged, from crops of the page.

* :mod:`.answers` - what an answer is and what it does to a field (pure rules: :func:`decide`).
* :mod:`.reader` - one request of crops, and applying its answers (:class:`CropReader`).
* :mod:`.agents` - the reviewer and the escalation agent, each composing a reader.

The review lifecycle as a whole is described in :mod:`agentic_extractor.core.review_ledger`.
"""

from agentic_extractor.agents.review.agents import VlmEscalationAgent, VlmReviewAgent
from agentic_extractor.agents.review.answers import (
    Decision,
    ReviewAnswer,
    Verdict,
    decide,
    parse_answers,
)
from agentic_extractor.agents.review.reader import CropReader
from agentic_extractor.core.confidence import MAX_REVIEW_CONFIDENCE

__all__ = [
    "MAX_REVIEW_CONFIDENCE",
    "CropReader",
    "Decision",
    "ReviewAnswer",
    "Verdict",
    "VlmEscalationAgent",
    "VlmReviewAgent",
    "decide",
    "parse_answers",
]
