"""Validation agent: schema conformance, field rules and cross-field business checks.

The cross-field business rules belong to the form: its contract's ``rules`` (for the AJ Bell
form, :mod:`agentic_extractor.forms.aj_bell_bare_trust.rules`).
It is also the *critic* in the agent loop: issues it marks ``reviewable`` (plus any
low-confidence candidate) are queued for the VLM reviewer in hybrid mode.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from pydantic import ValidationError

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.document import build_document
from agentic_extractor.core.paths import matches_any
from agentic_extractor.core.records import IssueCode, Severity, count_by_severity
from agentic_extractor.core.schema import pydantic_error_path, validate_document
from agentic_extractor.core.state import DocumentState
from agentic_extractor.forms import RuleInputs
from agentic_extractor.reading.glyphs import CLOSE_LOOK_ALIKES, TO_LETTER

# OCR's look-alikes: a letter that may be a digit, and a digit that may be a letter.
LOOK_ALIKE_DIGIT = CLOSE_LOOK_ALIKES
LOOK_ALIKE_LETTER = {digit: TO_LETTER[digit] for digit in set(CLOSE_LOOK_ALIKES.values())}
# One between two digits ("9O7"), or one between two letters ("K1M").
_LETTER_AMONG_DIGITS = re.compile(rf"(?<=\d)[{''.join(LOOK_ALIKE_DIGIT)}](?=\d)")
_DIGIT_AMONG_LETTERS = re.compile(rf"(?<=[A-Za-z])[{''.join(LOOK_ALIKE_LETTER)}](?=[A-Za-z])")


def look_alikes(value: str) -> list[tuple[str, str]]:
    """Each character of ``value`` that sits among the other kind (a letter among digits, a
    digit among letters) and has a look-alike there, with that look-alike, in order."""
    found = [
        (m.start(), m.group(), LOOK_ALIKE_DIGIT[m.group()])
        for m in _LETTER_AMONG_DIGITS.finditer(value)
    ]
    found += [
        (m.start(), m.group(), LOOK_ALIKE_LETTER[m.group()])
        for m in _DIGIT_AMONG_LETTERS.finditer(value)
    ]
    return [(ch, other) for _, ch, other in sorted(found)]


class ValidationAgent(Agent):
    name = "validation"
    role = "Schema, domain model and business rules; queues doubtful fields for review"
    replaces_issues = True  # re-validation after a review round starts from a clean slate

    def __init__(self, today: date | None = None) -> None:
        super().__init__()
        self.today = today  # None: the run's (DocumentState.today)

    def run(self, state: DocumentState) -> None:
        doc = build_document(state.candidates, state.form.schema)
        for issue in validate_document(doc, state.form.schema):
            reviewable = issue.path is not None and issue.path in state.candidates
            self.issue(
                state, Severity.ERROR, issue.code, issue.message, issue.path, reviewable=reviewable
            )
        self._domain_model(state, doc)
        self._field_rules(state)
        self._look_alike_glyphs(state)
        self._cross_field_rules(state, doc)
        self._confidence(state)
        self._queue_reviews(state)

        counts = count_by_severity(state.issues)
        self.tell(
            state,
            "validated",
            f"{counts['error']} errors, {counts['warning']} warnings, {counts['info']} info; "
            f"{len(state.review.queue)} field(s) queued for review",
            {"counts": counts, "review_queue": list(state.review.queue)},
        )

    # ------------------------------------------------------------------ rules
    def _domain_model(self, state: DocumentState, doc: dict[str, Any]) -> None:
        """Typed Pydantic gate: formats the JSON-Schema contract leaves implicit."""
        model = state.form.model
        flagged = {i.path for i in state.issues if i.agent == self.name}
        try:
            model.model_validate(doc)
        except ValidationError as exc:
            for err in exc.errors():
                path = pydantic_error_path(err["loc"])
                if path in flagged:
                    continue  # already reported by the JSON-Schema check
                self.issue(
                    state,
                    Severity.ERROR,
                    IssueCode.DOMAIN_VALIDATION,
                    f"{err['msg']} (got {err.get('input')!r})",
                    path,
                    reviewable=path in state.candidates,
                )

    def _look_alike_glyphs(self, state: DocumentState) -> None:
        """A critical value that may hold a look-alike glyph (``URN-KLMN-9O7132``: the O may be
        a 0) is for a person to check, however confident the reading: every check passes it.
        Not sent to a model (``FOR_A_PERSON``): a model's reading of the crop settles nothing
        about which glyph the writer meant that it would not settle anyway."""
        for path, cand in state.candidates.items():
            if not isinstance(cand.value, str) or not matches_any(path, state.form.critical_fields):
                continue
            if found := look_alikes(cand.value):
                which = ", ".join(f"{ch!r} may be {other!r}" for ch, other in found)
                self.issue(
                    state,
                    Severity.WARNING,
                    IssueCode.GLYPH_AMBIGUOUS,
                    f"{cand.value!r}: {which}; check it against the page",
                    path,
                    reviewable=False,
                )

    def _field_rules(self, state: DocumentState) -> None:
        config = state.settings.validation
        for path, cand in state.candidates.items():
            value = cand.value
            if value is None:
                continue
            # The form's own checks on one value (for this form: NI number prefixes).
            for finding in state.form.field_rules(path, value, cand.kind, config):
                self.issue(
                    state,
                    finding.severity,
                    finding.code,
                    finding.message,
                    finding.path,
                    reviewable=finding.reviewable,
                )
            if cand.kind == "date" and isinstance(value, str):
                try:
                    parsed = date.fromisoformat(value)
                except ValueError:
                    continue
                if parsed > (self.today or state.today):
                    self.issue(
                        state,
                        Severity.ERROR,
                        IssueCode.DATE_IN_FUTURE,
                        f"{value} is in the future",
                        path,
                        reviewable=True,
                    )
                elif parsed.year < 1900:
                    self.issue(
                        state,
                        Severity.ERROR,
                        IssueCode.DATE_IMPLAUSIBLE,
                        f"{value} is implausibly old",
                        path,
                        reviewable=True,
                    )

    def _cross_field_rules(self, state: DocumentState, doc: dict[str, Any]) -> None:
        """The business rules of the document's form (its contract's ``rules``)."""
        inputs = RuleInputs(
            doc,
            state.settings.validation,
            self.today or state.today,
            located=frozenset(state.regions),
            sections_found=frozenset(state.sections_found),
        )
        for finding in state.form.rules(inputs):
            self.issue(
                state,
                finding.severity,
                finding.code,
                finding.message,
                finding.path,
                reviewable=finding.reviewable,
            )

    def _confidence(self, state: DocumentState) -> None:
        threshold = state.settings.pipeline.review_confidence_threshold
        for path, cand in state.candidates.items():
            if cand.value is not None and cand.confidence < threshold:
                # A value with no place on the page (one derived from other evidence, such as
                # a declaration inferred from its wording and a signature) cannot be shown to
                # a model: it goes to a person, not into the review queue.
                showable = state.location(path) is not None
                self.issue(
                    state,
                    Severity.WARNING,
                    IssueCode.LOW_CONFIDENCE,
                    f"confidence {cand.confidence:.3f} below {threshold:g}"
                    + ("" if showable else f" ({cand.notes[-1] if cand.notes else 'derived'})"),
                    path,
                    reviewable=showable,
                )

    @staticmethod
    def _queue_reviews(state: DocumentState) -> None:
        queue: list[str] = []
        for issue in state.issues:
            if (
                issue.reviewable
                and issue.path
                and not state.review.answered(issue.path)
                and issue.path not in queue
            ):
                queue.append(issue.path)
        state.review.requeue(queue)
