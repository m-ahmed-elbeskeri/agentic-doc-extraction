"""One document's review state: the fields queued for a model, and what the models said.

Its methods are the only way to change it. The validator queues reviewable fields
(:meth:`requeue`), a reviewer records each answer (:meth:`record`; a skipped field stays
queued), a cascade passes unsure answers on (:meth:`escalate`), and a confident answer settles
how a field was read (:meth:`sure`, used by ``DocumentState.settle_reviewed``). Whether a field
needs a person is ``Issue.needs_person``, not the ledger.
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
