"""The blackboard every agent reads from and writes to."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from agentic_extractor.config import Settings
from agentic_extractor.template import FormTemplate
from agentic_extractor.types import AgentMessage, BBox, FieldCandidate, Issue, Page, TextLine


@dataclass(slots=True)
class DocumentState:
    source: Path
    settings: Settings
    template: FormTemplate
    strategy: str = "rules"
    pages: list[Page] = field(default_factory=list)
    form_pages: set[int] = field(default_factory=set)  # pages carrying the form footer
    sections_found: list[str] = field(default_factory=list)
    candidates: dict[str, FieldCandidate] = field(default_factory=dict)
    regions: dict[str, tuple[int, BBox]] = field(default_factory=dict)  # where answers live
    issues: list[Issue] = field(default_factory=list)
    messages: list[AgentMessage] = field(default_factory=list)
    review_queue: list[str] = field(default_factory=list)
    reviewed: set[str] = field(default_factory=set)
    # Review answers given below vlm.escalate_below, for the escalation agent to re-read.
    escalation_queue: list[str] = field(default_factory=list)
    # Each reviewed field's value before review, so a second opinion sees what the first
    # reviewer saw rather than the first reviewer's answer (which would anchor it).
    pre_review: dict[str, Any] = field(default_factory=dict)
    output: dict[str, Any] = field(default_factory=dict)
    timings: dict[str, float] = field(default_factory=dict)
    usage: dict[str, Any] = field(default_factory=dict)
    trace_id: str | None = None  # OpenTelemetry trace of this run, when tracing is on

    # ------------------------------------------------------------------ messaging
    def send(
        self,
        sender: str,
        recipient: str,
        kind: str,
        summary: str,
        payload: dict[str, Any] | None = None,
    ) -> None:
        self.messages.append(AgentMessage(sender, recipient, kind, summary, payload or {}))

    # ------------------------------------------------------------------ candidates
    def propose(self, candidate: FieldCandidate, *, replace: bool = False) -> bool:
        """Record a candidate; keeps the more confident one unless ``replace``."""
        current = self.candidates.get(candidate.path)
        if replace or current is None or candidate.confidence > current.confidence:
            self.candidates[candidate.path] = candidate
            return True
        return False

    def value(self, path: str) -> Any:
        cand = self.candidates.get(path)
        return cand.value if cand else None

    # ------------------------------------------------------------------ layout queries
    def has_section(self, key: str) -> bool:
        return key in self.sections_found

    def section_lines(self, key: str) -> list[TextLine]:
        out: list[TextLine] = []
        for page in self.pages:
            for section, y0, y1 in page.section_spans:
                if section == key:
                    out.extend(ln for ln in page.lines if y0 <= ln.bbox.cy < y1)
        return out

    def section_pages(self, key: str) -> list[int]:
        return [p.number for p in self.pages if any(s == key for s, _, _ in p.section_spans)]

    def page(self, number: int) -> Page:
        return self.pages[number - 1]

    def all_lines(self) -> list[TextLine]:
        return [ln for page in self.pages for ln in page.lines]
