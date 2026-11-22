"""The review lifecycle of one document: which fields are in doubt and what the models said.

Every rule about "is this field still in doubt?" is here or in the
:attr:`~agentic_extractor.core.records.Issue.needs_person` property, and the ledger's methods
are the only way to change its state:

1. The validation agent queues the fields whose issues are ``reviewable`` (:meth:`requeue`),
   each time it runs, leaving out fields a model has already answered.
2. A review agent records each answer it gets (:meth:`record`), with the answer's confidence.
   A field the model skipped, or a request that failed, records nothing, so the field stays
   queued and keeps its flags.
3. In a cascade the reviewer hands its unsure answers on (:meth:`escalate`); the escalation
   agent takes them (:meth:`take_escalations`) and gives back those it could not ask about
   (:meth:`retry_escalations`), for the next round.
4. After each review round, :meth:`DocumentState.settle_reviewed` withdraws the doubts about how
   a field was *read* (``SETTLED_BY_REVIEW``) for the fields whose latest answer is confident
   (:meth:`sure`). An unsure answer settles nothing.
5. After the last round, every field still queued and unanswered (:meth:`pending`) gets
   ``NOT_REVIEWED``.

A field needs a person when any issue on it, or on its section or record, does
(:attr:`agentic_extractor.core.records.Issue.needs_person`,
:func:`agentic_extractor.metrics.is_flagged`): the rule both the run report and the eval's
silent-error count use.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any


@dataclass(slots=True)
class ReviewLedger:
    _queue: list[str] = field(default_factory=list)
    # Each answered field's latest answer confidence (the escalation agent's, when it re-read).
    _answers: dict[str, float] = field(default_factory=dict)
    _escalation: list[str] = field(default_factory=list)
    # Each answered field's value before review, so a second opinion sees what the first
    # reviewer saw rather than the first reviewer's answer (which would anchor it).
    _before: dict[str, Any] = field(default_factory=dict)

    # ------------------------------------------------------------------ the queue
    def requeue(self, paths: Iterable[str]) -> None:
        """The fields a model should read now (the validator's view), minus those answered."""
        self._queue = [p for p in dict.fromkeys(paths) if p not in self._answers]

    @property
    def queue(self) -> tuple[str, ...]:
        return tuple(self._queue)

    def pending(self) -> list[str]:
        """Queued fields no model has answered yet, in queue order."""
        return [p for p in self._queue if p not in self._answers]

    # ------------------------------------------------------------------ answers
    def record(self, path: str, confidence: float, value_before: Any) -> None:
        """A model answered ``path`` with this confidence."""
        self._before.setdefault(path, value_before)
        self._answers[path] = confidence

    def answered(self, path: str) -> bool:
        return path in self._answers

    def has_answers(self) -> bool:
        """Whether a model has answered any field yet."""
        return bool(self._answers)

    def sure(self, at: float) -> set[str]:
        """Answered fields whose latest answer has at least confidence ``at``."""
        return {path for path, confidence in self._answers.items() if confidence >= at}

    @property
    def before(self) -> Mapping[str, Any]:
        """Each answered field's value before any review (read-only)."""
        return MappingProxyType(self._before)

    # ------------------------------------------------------------------ the cascade
    def escalate(self, paths: Iterable[str]) -> None:
        """Answers the reviewer was unsure of, for the escalation agent."""
        self._escalation += [p for p in paths if p not in self._escalation]

    @property
    def escalation(self) -> tuple[str, ...]:
        return tuple(self._escalation)

    def take_escalations(self) -> list[str]:
        """The answers waiting for a second opinion; the escalation agent now owns them."""
        taken, self._escalation = self._escalation, []
        return taken

    def retry_escalations(self, paths: Iterable[str]) -> None:
        """Escalations that could not be asked about, to try again next round."""
        self.escalate(paths)
