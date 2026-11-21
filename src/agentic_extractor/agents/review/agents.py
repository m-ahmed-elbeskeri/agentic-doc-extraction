"""The two review agents. Each composes a :class:`CropReader`; neither inherits from the other.

* :class:`VlmReviewAgent` - the critic loop: receives the fields the validation agent
  flagged, looks at tight image crops of just those fields and returns corrections.
* :class:`VlmEscalationAgent` - the second opinion in a cascade: re-reads with a stronger
  model only the answers the reviewer gave with low confidence.

Both show every field they have in one round, in requests of at most
``MAX_FIELDS_PER_REQUEST`` crops; a later round is for fields the re-check newly flags and for
requests that failed.
"""

from __future__ import annotations

from agentic_extractor.agents.base import ReviewAgent
from agentic_extractor.agents.model_io import Prices
from agentic_extractor.agents.review.reader import CropReader
from agentic_extractor.core.records import IssueCode, Severity
from agentic_extractor.core.state import DocumentState
from agentic_extractor.vlm import VlmClient


class VlmReviewAgent(ReviewAgent):
    name = "vlm_reviewer"
    role = "A model re-reads the crops of the flagged fields"

    def __init__(
        self,
        client: VlmClient,
        *,
        escalate_below: float | None = None,
        prices: Prices | None = None,
    ) -> None:
        """``escalate_below``: in a cascade, answers below this confidence go to the
        escalation agent (the plan sets it when there is one)."""
        super().__init__()
        self.escalate_below = escalate_below
        self.reader = CropReader(
            self, client, independent=False, failure_code=IssueCode.VLM_REVIEW_FAILED, prices=prices
        )

    def has_work(self, state: DocumentState) -> bool:
        return bool(self._showable(state))

    def run(self, state: DocumentState) -> None:
        # A failed request's fields stay queued and flagged: the next round asks again, and
        # when rounds run out each one is flagged NOT_REVIEWED.
        readings, _ = self.reader.review(state, self._showable(state))
        for reading in readings:
            self.tell(
                state,
                "fields_reviewed",
                f"reviewed {len(reading.shown)} flagged field(s); {reading.changed} corrected",
                {"reviewed": reading.shown, "changed": reading.changed},
            )
            threshold = self.escalate_below
            # Unsure answers about a field there is something to decide on (not "nothing
            # written" about a field nothing was read for).
            doubtful = [
                a.path
                for a in reading.answers
                if threshold is not None
                and a.confidence < threshold
                and (a.value is not None or a.path in state.candidates)
            ]
            if doubtful and threshold is not None:
                state.review.escalate(doubtful)
                self.tell(
                    state,
                    "escalate",
                    f"{len(doubtful)} answer(s) below {threshold:.2f} confidence",
                    {"paths": doubtful},
                )

    def close(self, state: DocumentState) -> None:
        """After the last round: every field still queued goes to a person instead, and a
        failed request about a field no longer queued (a re-check settled it) is no longer news."""
        rounds = state.settings.pipeline.max_review_rounds
        still = set(state.review.pending())
        settled = {
            i.path
            for i in state.issues
            if i.code == IssueCode.VLM_REVIEW_FAILED and i.path not in still
        }
        state.retract(codes={IssueCode.VLM_REVIEW_FAILED}, paths=settled)
        for path in state.review.pending():
            why = (
                "it has no location on the page to show a model"
                if state.location(path) is None
                else f"no review answer within {rounds} round(s)"
            )
            self.issue(
                state,
                Severity.WARNING,
                IssueCode.NOT_REVIEWED,
                f"flagged for review but not reviewed: {why}",
                path,
            )

    @staticmethod
    def _showable(state: DocumentState) -> list[str]:
        """Queued fields not yet answered that can be shown (a field with no place on the
        page is left for a person rather than taking a place in a request)."""
        return [p for p in state.review.pending() if state.location(p)]


class VlmEscalationAgent(ReviewAgent):
    """The second opinion in a review cascade.

    The reviewer runs on a cheap model and passes on every answer it gave below its
    ``escalate_below`` confidence. This agent re-reads only those crops with a stronger model
    (`vlm.escalate_model`), shown what the reviewer was shown, not the reviewer's answer (which
    would anchor it). Its answers replace the reviewer's by the same rules (`decide`); if it
    cannot answer, the reviewer's stand and a failed request is asked again next round.
    """

    name = "vlm_escalation"
    role = "A stronger model re-reads the answers the reviewer was unsure of"

    def __init__(self, client: VlmClient, *, prices: Prices | None = None) -> None:
        super().__init__()
        self.reader = CropReader(
            self,
            client,
            independent=True,
            failure_code=IssueCode.VLM_ESCALATION_FAILED,
            prices=prices,
        )

    def has_work(self, state: DocumentState) -> bool:
        return bool(state.review.escalation)

    def close(self, state: DocumentState) -> None:
        """A failed second opinion stays flagged only while it was still to be retried."""
        still = set(state.review.escalation)
        settled = {
            i.path
            for i in state.issues
            if i.code == IssueCode.VLM_ESCALATION_FAILED and i.path not in still
        }
        state.retract(codes={IssueCode.VLM_ESCALATION_FAILED}, paths=settled)

    def run(self, state: DocumentState) -> None:
        readings, failed = self.reader.review(state, state.review.take_escalations())
        for reading in readings:
            self.tell(
                state,
                "fields_reviewed",
                f"re-read {len(reading.shown)} doubtful answer(s) with {reading.model}; "
                f"{reading.changed} changed",
                {"reviewed": reading.shown, "changed": reading.changed},
            )
        state.review.retry_escalations(failed)
