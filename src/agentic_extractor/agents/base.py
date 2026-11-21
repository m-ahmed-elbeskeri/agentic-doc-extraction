from __future__ import annotations

import logging
import time
from abc import ABC, abstractmethod
from typing import Any

from agentic_extractor.core.records import NEXT_AGENT, AnyCode, Issue, Severity
from agentic_extractor.core.state import DocumentState
from agentic_extractor.tracing import span


class Agent(ABC):
    """A specialised step that reads/writes the shared :class:`DocumentState`.

    Agents never call each other directly: they communicate through messages and
    candidates on the blackboard, which keeps every hand-off visible in the run report.
    """

    name: str = "agent"
    #: What it does, in one line (the run report and the web app's pipeline diagram show it).
    role: str = ""
    #: An agent that checks the whole document again each time it runs (the normaliser, the
    #: validator) replaces its earlier issues, so they always describe the current values.
    #: One that acts only on new fields each round (a reviewer) keeps them.
    replaces_issues: bool = False

    def __init__(self) -> None:
        self.log = logging.getLogger(f"agentic_extractor.{self.name}")

    def __call__(self, state: DocumentState) -> DocumentState:
        start = time.perf_counter()
        self.log.debug("start")
        if self.replaces_issues:
            state.retract(agent=self.name)
        before = (len(state.candidates), len(state.issues), len(state.messages))
        with span(f"agent.{self.name}", "AGENT", **{"agx.agent": self.name}) as current:
            self.run(state)
            current.set_attribute("agx.candidates", len(state.candidates))
            current.set_attribute("agx.issues", len(state.issues))
            current.set_attribute("agx.candidates_delta", len(state.candidates) - before[0])
            current.set_attribute("agx.issues_delta", len(state.issues) - before[1])
            for message in state.messages[before[2] :]:
                current.add_event(
                    f"message to {message.recipient}",
                    {"kind": message.kind, "summary": message.summary[:500]},
                )
        elapsed = time.perf_counter() - start
        state.timings[self.name] = state.timings.get(self.name, 0.0) + elapsed
        self.log.info("done in %.2fs", elapsed)
        return state

    @abstractmethod
    def run(self, state: DocumentState) -> None: ...

    def tell(
        self,
        state: DocumentState,
        kind: str,
        summary: str,
        payload: dict[str, Any] | None = None,
        *,
        to: str | None = None,
    ) -> None:
        """Leave a message on the blackboard for ``to``, or by default for whichever agent acts
        on this one's results next: the orchestrator fills that in from the plan as it runs."""
        state.send(self.name, to or NEXT_AGENT, kind, summary, payload)

    def issue(
        self,
        state: DocumentState,
        severity: Severity,
        code: AnyCode,
        message: str,
        path: str | None = None,
        *,
        reviewable: bool = False,
    ) -> None:
        state.issues.append(Issue(severity, code, message, path, self.name, reviewable))


class ReviewAgent(Agent):
    """An agent that runs in review rounds (see ExtractionPipeline._review_loop)."""

    @abstractmethod
    def has_work(self, state: DocumentState) -> bool:
        """Whether another review round would give this agent anything to do."""

    @abstractmethod
    def close(self, state: DocumentState) -> None:
        """Called once after the last review round, to settle what is still open."""
