from __future__ import annotations

import logging
import time
from abc import ABC, abstractmethod

from agentic_extractor.state import DocumentState
from agentic_extractor.tracing import span
from agentic_extractor.types import Issue, Severity


class Agent(ABC):
    """A specialised step that reads/writes the shared :class:`DocumentState`.

    Agents never call each other directly: they communicate through messages and
    candidates on the blackboard, which keeps every hand-off visible in the run report.
    """

    name: str = "agent"

    def __init__(self) -> None:
        self.log = logging.getLogger(f"agentic_extractor.{self.name}")

    def __call__(self, state: DocumentState) -> DocumentState:
        start = time.perf_counter()
        self.log.debug("start")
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

    def issue(
        self,
        state: DocumentState,
        severity: Severity,
        code: str,
        message: str,
        path: str | None = None,
        *,
        reviewable: bool = False,
    ) -> None:
        state.issues.append(Issue(severity, code, message, path, self.name, reviewable))
