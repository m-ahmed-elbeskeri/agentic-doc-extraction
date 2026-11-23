"""The blackboard every agent reads from and writes to."""

from __future__ import annotations

import threading
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING, Any

from agentic_extractor.config import RunStrategy, Settings
from agentic_extractor.core.records import (
    SETTLED_BY_REVIEW,
    AgentMessage,
    AnyCode,
    BBox,
    CandidateFlag,
    FieldCandidate,
    Issue,
    Page,
    TextLine,
)
from agentic_extractor.core.review_ledger import ReviewLedger
from agentic_extractor.core.shapes import ModelUsage
from agentic_extractor.core.template import FormTemplate

if TYPE_CHECKING:  # the forms are a layer above: the contract is given, not looked up
    from agentic_extractor.forms import FormContract


class RunStopped(Exception):
    """A run asked to stop (its ``stop`` event set) stopped before its next step."""


_KEEP: Any = object()  # amend(): a part left out stays as it was


@dataclass(slots=True)
class DocumentState:
    source: Path
    settings: Settings
    template: FormTemplate
    form: FormContract  # the template's output contract (schema, model, rules)
    strategy: RunStrategy = "rules"
    pages: list[Page] = field(default_factory=list)
    form_pages: set[int] = field(default_factory=set)  # pages carrying the form footer
    sections_found: list[str] = field(default_factory=list)
    candidates: dict[str, FieldCandidate] = field(default_factory=dict)
    regions: dict[str, tuple[int, BBox]] = field(default_factory=dict)  # where answers live
    issues: list[Issue] = field(default_factory=list)
    messages: list[AgentMessage] = field(default_factory=list)
    review: ReviewLedger = field(default_factory=ReviewLedger)  # see review_ledger.py
    output: dict[str, Any] = field(default_factory=dict)
    timings: dict[str, float] = field(default_factory=dict)
    usage: dict[str, ModelUsage] = field(default_factory=dict)  # by agent (agents/model_io.py)
    trace_id: str | None = None  # OpenTelemetry trace of this run, when tracing is on
    # The PDF's sha256 (set by the OCR agent): which document a model's answer is about, so a
    # recorded answer is never replayed for another document.
    document_id: str = ""
    # The run's date: two-digit years are read against it and dates after it are refused, so a
    # run (or a test) is the same whatever day it is repeated on.
    today: date = field(default_factory=date.today)
    # Set from another thread to stop the run (a cancelled job): the orchestrator checks it
    # between agents, and agents that make several model requests check it between them.
    stop: threading.Event | None = field(default=None, repr=False)

    def check_stop(self) -> None:
        """Raise :class:`RunStopped` if the run has been asked to stop."""
        if self.stop is not None and self.stop.is_set():
            raise RunStopped("stopped on request")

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

    # ------------------------------------------------------------------ issues
    # Agents raise issues with `Agent.issue` (the orchestrator adds one itself: the warning
    # when `auto` falls back to rules); they are withdrawn only through these two methods.
    def retract(
        self,
        *,
        agent: str | None = None,
        codes: Collection[AnyCode] | None = None,
        paths: Collection[str | None] | None = None,
    ) -> None:
        """Withdraw the issues matching every filter given: by this agent, with these codes,
        on these paths."""
        self.issues = [
            i
            for i in self.issues
            if not (
                (agent is None or i.agent == agent)
                and (codes is None or i.code in codes)
                and (paths is None or i.path in paths)
            )
        ]

    def settle_reviewed(self) -> None:
        """Retract the reading doubts on fields a model has answered at or above
        ``pipeline.review_confidence_threshold``; a less sure answer settles nothing."""
        sure = self.review.sure(self.settings.pipeline.review_confidence_threshold)
        self.retract(codes=SETTLED_BY_REVIEW, paths=sure)

    # ------------------------------------------------------------------ candidates
    def propose(self, candidate: FieldCandidate, *, replace: bool = False) -> bool:
        """Record a candidate; keeps the more confident one unless ``replace``."""
        current = self.candidates.get(candidate.path)
        if replace or current is None or candidate.confidence > current.confidence:
            self.candidates[candidate.path] = candidate
            return True
        return False

    def revise(
        self,
        path: str,
        value: Any,
        *,
        by: str,
        note: str,
        confidence: float,
        raw: str | None = None,
        repair: bool = True,
    ) -> None:
        """Change an existing candidate's value, recording who changed it and why: the agent
        becomes its source and the note joins its history. ``repair`` counts it as a repair."""
        self.amend(
            path,
            value=value,
            source=by,
            confidence=confidence,
            raw=raw,
            notes=[note],
            repairs=int(repair),
        )

    def amend(
        self,
        path: str,
        *,
        value: Any = _KEEP,
        source: str | None = None,
        confidence: float | None = None,
        raw: str | None = None,
        notes: Sequence[str] = (),
        repairs: int = 0,
        penalised_invalid: str | None = None,
        flags: Collection[CandidateFlag] = (),
    ) -> None:
        """Change a candidate in place; agents change one only through this.

        Sets whichever of value, source, confidence, raw and ``penalised_invalid`` are given
        (the rest stay), appends ``notes`` to the field's history, adds ``repairs`` to its
        count and ``flags`` to its flags, so every change is recorded."""
        cand = self.candidates[path]
        if value is not _KEEP:
            cand.value = value
        if source is not None:
            cand.source = source
        if confidence is not None:
            cand.confidence = confidence
        if raw is not None:
            cand.raw = raw
        cand.notes.extend(notes)
        cand.repairs += repairs
        cand.flags.update(flags)
        if penalised_invalid is not None:  # the invalid value its confidence was lowered for
            cand.penalised_invalid = penalised_invalid

    def value(self, path: str) -> Any:
        cand = self.candidates.get(path)
        return cand.value if cand else None

    # ------------------------------------------------------------------ layout queries
    def location(self, path: str) -> tuple[int, BBox] | None:
        """Where a field's answer is on the page: its value's box, else the answer area the
        template located; None when neither is known. The one rule for whether a field can be
        shown to a model (a crop of it) or only to a person."""
        cand = self.candidates.get(path)
        if cand and cand.page and cand.bbox:
            return cand.page, cand.bbox
        return self.regions.get(path)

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
