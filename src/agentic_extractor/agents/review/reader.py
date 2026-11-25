"""Reading flagged fields with a model: one request of crops, and applying its answers.

Both review agents compose a :class:`CropReader`; what differs between them (which model, what
the model is shown, how a failure is reported) is passed in, not inherited.
"""

from __future__ import annotations

from dataclasses import dataclass
from string import Template

from agentic_extractor.agents.base import Agent
from agentic_extractor.agents.review.answers import (
    ReviewAnswer,
    Verdict,
    decide,
    parse_answers,
    review_schema,
)
from agentic_extractor.core.confidence import MAX_REVIEW_CONFIDENCE, REPAIR_CONFIDENCE_FACTOR
from agentic_extractor.core.records import (
    MEANING,
    BBox,
    FieldCandidate,
    IssueCode,
    Kind,
    Severity,
)
from agentic_extractor.core.state import DocumentState
from agentic_extractor.core.template import Defaults
from agentic_extractor.reading import marks
from agentic_extractor.reading.glyphs import Normalized
from agentic_extractor.reading.normalize import normalize
from agentic_extractor.vlm import VlmClient, VlmError, VlmImage, VlmRequest
from agentic_extractor.vlm.base import prompt_hash
from agentic_extractor.vlm.model_io import Prices, kind_for, prompt, record_usage

# Issues that are not another check doubting a value: the review's own, and low confidence
# (the reason a field was sent at all).
NOT_A_DOUBT = frozenset(
    {
        IssueCode.LOW_CONFIDENCE,
        IssueCode.REVIEW_DISAGREES,
        IssueCode.VLM_REVIEW_FAILED,
        IssueCode.VLM_ESCALATION_FAILED,
        IssueCode.NOT_REVIEWED,
    }
)

MAX_FIELDS_PER_REQUEST = 20
# Issues about how review requests went, not about a field's value: never shown to a model.
REQUEST_OUTCOMES = frozenset(
    {IssueCode.VLM_REVIEW_FAILED, IssueCode.VLM_ESCALATION_FAILED, IssueCode.NOT_REVIEWED}
)
# What a review agent wrote about a field's value: hidden from an independent second opinion.
REVIEW_NOTES = frozenset({IssueCode.REVIEW_DISAGREES})
# For a person only: a repair the normaliser made, a look-alike glyph in a critical value, or
# a model's reading that came with no confidence says nothing a model reading the crop needs
# (and a model's question must not depend on it).
FOR_A_PERSON = frozenset(
    {IssueCode.VALUE_REPAIRED, IssueCode.GLYPH_AMBIGUOUS, IssueCode.CONFIDENCE_MISSING}
)


def review_crop(box: BBox, g: Defaults) -> BBox:
    """The answer box widened to include the printed label above it and a sloping hand
    (margins from the template's ``defaults``)."""
    return BBox(
        max(0.0, box.x0 - g.review_crop_sides),
        max(0.0, box.y0 - g.review_crop_above),
        min(1.0, box.x1 + g.review_crop_sides),
        min(1.0, box.y1 + g.review_crop_below),
    )


@dataclass(frozen=True, slots=True)
class Asked:
    """One request: the fields it showed, and its answers (``ok`` False: the request failed)."""

    shown: list[str]
    answers: list[ReviewAnswer]
    model: str = ""
    ok: bool = True


@dataclass(frozen=True, slots=True)
class Reading:
    """What one request read: its answers, the model, the fields shown, how many changed."""

    answers: list[ReviewAnswer]
    model: str
    shown: list[str]
    changed: int


class CropReader:
    """Shows a model crops of flagged fields, on behalf of ``agent``, and applies its answers.

    ``independent``: show each field's value from before any review (a second opinion that is
    not anchored on the first reviewer's answer). ``failure_code``: the issue a failed request
    raises on each field it would have shown; a later request that shows the field withdraws it.
    """

    def __init__(
        self,
        agent: Agent,
        client: VlmClient,
        *,
        independent: bool,
        failure_code: IssueCode,
        prices: Prices | None = None,
    ) -> None:
        self.agent = agent
        self.client = client
        self.prices = prices or Prices()
        self.independent = independent
        self.failure_code = failure_code

    def review(self, state: DocumentState, paths: list[str]) -> tuple[list[Reading], list[str]]:
        """Show ``paths`` in requests of at most ``MAX_FIELDS_PER_REQUEST`` and apply every
        answer. Returns what each request read, and the fields whose request failed (each
        flagged with ``failure_code`` until a later request shows it)."""
        readings: list[Reading] = []
        failed: list[str] = []
        for start in range(0, len(paths), MAX_FIELDS_PER_REQUEST):
            state.check_stop()  # a cancelled run asks nothing more
            batch = paths[start : start + MAX_FIELDS_PER_REQUEST]
            asked = self.ask(state, batch)
            if not asked.ok:  # ask again later about what it showed (an empty crop is never shown)
                failed += asked.shown
                continue
            if not asked.shown:
                continue
            changed = sum(self.apply(state, answer, asked.model) for answer in asked.answers)
            readings.append(Reading(asked.answers, asked.model, asked.shown, changed))
        return readings, failed

    def ask(self, state: DocumentState, paths: list[str]) -> Asked:
        """Send one request about the fields that can be shown. A failure is raised as
        ``failure_code`` on each field it showed."""
        request, shown = self.build_request(paths, state)
        if not shown:
            return Asked([], [])
        # A field shown again settles any earlier failure to read it, whatever this one does.
        state.retract(agent=self.agent.name, codes={self.failure_code}, paths=shown)
        try:
            response = self.client.complete_json(request)
        except VlmError as exc:
            for path in shown:
                self.agent.issue(state, Severity.WARNING, self.failure_code, str(exc), path)
            return Asked(shown, [], ok=False)
        record_usage(state, self.agent.name, response, self.prices)
        return Asked(shown, parse_answers(response.data, shown), response.model)

    def apply(self, state: DocumentState, answer: ReviewAnswer, model: str) -> int:
        """Apply one answer (see :func:`decide`); 1 if it changed the value."""
        path, name = answer.path, self.agent.name
        current = state.candidates.get(path)
        old = current.value if current else None
        kind = current.kind if current else kind_for(path, state)
        normalised = normalize(kind, answer.value, state.settings.normalization, today=state.today)
        new = normalised.value
        # Only an answered field counts as reviewed; one the model skipped stays in doubt.
        state.review.record(path, answer.confidence, old)
        # This answer decides the field: an earlier review's disagreement no longer stands.
        state.retract(codes={IssueCode.REVIEW_DISAGREES}, paths={path})
        pipeline = state.settings.pipeline
        decision = decide(
            old,
            new,
            exists=current is not None,
            confidence=answer.confidence,
            sure_at=pipeline.review_confidence_threshold,
            override_at=pipeline.review_override_confidence,
            disputed=self._disputed(state, path),
            valid=normalised.ok,
        )
        # Capped at 0.95 but never below the bar it met, so a sure answer clears the bar.
        confidence = min(
            answer.confidence, max(MAX_REVIEW_CONFIDENCE, pipeline.review_confidence_threshold)
        )
        if decision.verdict is Verdict.SKIP:
            return 0
        if decision.verdict is Verdict.CONFIRM and current is not None:
            state.amend(
                path,
                confidence=max(current.confidence, confidence),
                notes=[f"confirmed by {name}: {answer.reason}"],
            )
            return 0
        if decision.verdict is Verdict.KEEP and current is not None:
            self._keep(state, current, answer, new, decision.why)
            return 0
        self._replace(state, current, answer, model, kind, normalised, confidence)
        return 1

    def _keep(
        self,
        state: DocumentState,
        current: FieldCandidate,
        answer: ReviewAnswer,
        new: object,
        why: str,
    ) -> None:
        """The value stands against this answer: note the disagreement for a person."""
        note = f"{self.agent.name} read {new!r} at confidence {answer.confidence:.2f}"
        state.amend(current.path, notes=[f"{note}: kept {current.value!r} ({why})"])
        self.agent.issue(
            state,
            Severity.WARNING,
            IssueCode.REVIEW_DISAGREES,
            f"{note}; kept {current.value!r} for a person to check ({why})",
            current.path,
        )

    def _replace(
        self,
        state: DocumentState,
        current: FieldCandidate | None,
        answer: ReviewAnswer,
        model: str,
        kind: Kind,
        normalised: Normalized,
        confidence: float,
    ) -> None:
        """The answer becomes the field's value, keeping the field's history."""
        path, name = answer.path, self.agent.name
        old = current.value if current else None
        notes = [
            *(current.notes if current else []),
            f"review changed {old!r} -> {normalised.value!r}: {answer.reason} ({name})",
        ]
        repairs = current.repairs if current else 0
        if normalised.repairs:  # the model's own answer needed repairing: say so, trust it less
            notes += normalised.repairs
            repairs += len(normalised.repairs)
            confidence *= REPAIR_CONFIDENCE_FACTOR
        located = state.location(path)  # where the model read it: the box, or the region shown
        state.propose(
            FieldCandidate(
                path=path,
                value=normalised.value,
                confidence=confidence,
                source=f"{name}:{model}",
                raw=answer.value,
                page=located[0] if located else None,
                bbox=located[1] if located else None,
                notes=notes,  # the field's history is kept: repairs, evidence, earlier reviews
                repairs=repairs,
                kind=kind,
                flags=set(current.flags) if current else set(),  # and what agents decided
            ),
            replace=True,
        )

    @staticmethod
    def _disputed(state: DocumentState, path: str) -> bool:
        """Whether another check doubts the field's value (the review's own issues and a mere
        low confidence do not count)."""
        return any(i.path == path and i.code not in NOT_A_DOUBT for i in state.issues)

    def build_request(self, paths: list[str], state: DocumentState) -> tuple[VlmRequest, list[str]]:
        """One request with a crop and a line of context per field; and the fields it covers
        (a field with no location on the page cannot be shown, so it is left out)."""
        images: list[VlmImage] = []
        items: list[str] = []
        shown: list[str] = []
        asked: list[tuple[object, ...]] = []  # each shown field: path, page, what it showed
        for path in paths:
            located = state.location(path)
            if located is None:
                continue
            crop = marks.crop(
                state.page(located[0]).image, review_crop(located[1], state.template.defaults)
            )
            if crop.size == 0:
                continue
            number = len(shown) + 1
            images.append(VlmImage(marks.to_png(crop), f"Crop {number} - field `{path}`:"))
            item, showed = self._review_item(number, path, state)
            items.append(item)
            shown.append(path)
            asked.append((path, located[0], *showed))
        template = prompt("review_fields")
        text = Template(template).substitute(form_name=state.template.name, items="\n".join(items))
        # The replay key: the question as asked, not the crops' bytes, so a library update that
        # changes a pixel still finds the recorded answer.
        replay = (
            "escalation" if self.independent else "review",
            prompt_hash(template),
            tuple(asked),
            ("document", state.document_id),  # last: an answer is about one document
        )
        request = VlmRequest(
            prompt("system"),
            text,
            tuple(images),
            review_schema(shown),
            "review",
            replay,
            template_id=state.template.id,
        )
        return request, shown

    def _review_item(
        self, number: int, path: str, state: DocumentState
    ) -> tuple[str, tuple[object, ...]]:
        """One field's prompt line (format, value shown, why flagged) and what it showed the
        model, for the replay key.

        Flags are shown as codes and their fixed meanings, never as messages, which may quote
        another reading. A field whose only doubt is the cross-check's is asked blind, so the
        model cannot just confirm the first reading.
        """
        cand = state.candidates.get(path)
        current = cand.value if cand else None
        shown = state.review.before.get(path, current) if self.independent else current
        # Why the field is in doubt; how earlier requests went is not the model's business, and
        # a second opinion must not see the first reviewer's reading in a disagreement note.
        hidden = (
            REQUEST_OUTCOMES | FOR_A_PERSON | (REVIEW_NOTES if self.independent else frozenset())
        )
        doubts = [i for i in state.issues if i.path == path and i.code not in hidden]
        kind = cand.kind if cand else kind_for(path, state)
        codes = tuple(dict.fromkeys(str(i.code) for i in doubts))  # in order, once each
        # Blind when the only doubt about the value is the cross-check's: low confidence and
        # earlier request outcomes are not doubts about what is written (NOT_A_DOUBT).
        if tuple(c for c in codes if c not in NOT_A_DOUBT) == (IssueCode.OCR_DISAGREES,):
            return (
                f"{number}. `{path}` (format: {kind}) - current value: not shown, read it from "
                "the crop - flagged: two independent OCR reads of it disagree",
                ("blind",),
            )
        meanings = {**state.form.meanings, **MEANING}
        reasons = "; ".join(f"{code}: {meanings.get(code, code.lower())}" for code in codes)
        return (
            f"{number}. `{path}` (format: {kind})"
            f" - current value: {shown!r} - flagged: {reasons or 'n/a'}",
            (repr(shown), codes),
        )
