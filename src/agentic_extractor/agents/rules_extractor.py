"""Rule-based extraction agent: label-anchored regions + pixel checks, driven by the template.

For each template field it finds the printed label inside the right section, derives the
answer region relative to that label, and reads it (OCR text, tick-box ink, strike-throughs
or signature ink). It never guesses: a blank region yields no candidate (or an explicit
``None`` for nullable fields), and every candidate records its page, region and evidence.
"""

from __future__ import annotations

from collections.abc import Sequence

from agentic_extractor.agents.base import Agent
from agentic_extractor.agents.rules_marks import MarkReaders, MarkReading
from agentic_extractor.core.records import BBox, FieldCandidate, Severity, TextLine
from agentic_extractor.core.state import DocumentState
from agentic_extractor.core.template import FieldSpec, FormTemplate, Match
from agentic_extractor.reading.derived_rules import derived_rule

# How sure a reading is, where no recogniser gives a confidence.
BLANK_BOX_CONFIDENCE = 0.9  # an empty answer box: a clear reading of "nothing written"


class RulesExtractionAgent(Agent):
    """Reads every template field: text itself, pen marks with :class:`MarkReaders`, derived
    fields by their rule (see :mod:`agentic_extractor.reading.derived_rules`)."""

    name = "rules_extractor"
    role = "Reads every field from the template's answer zones, tick boxes and signatures"

    def __init__(self) -> None:
        super().__init__()
        self.marks = MarkReaders()

    def run(self, state: DocumentState) -> None:
        template = state.template
        vocab = template.label_vocabulary()
        found = blank = 0
        derived = [f for f in template.fields if f.kind == "derived"]
        for spec in template.fields:
            if spec.kind == "derived" or not state.has_section(spec.section):
                continue
            lines = state.section_lines(spec.section)
            produced = self._extract(spec, lines, state, template, vocab)
            found += produced
            blank += not produced
        for spec in derived:  # derived rules read other fields' results
            if state.has_section(spec.section):
                found += self._derive(spec, state)
        self.tell(
            state,
            "candidates_proposed",
            f"{found} field candidates from {len(state.sections_found)} sections "
            f"({blank} template fields blank or absent)",
            {"candidates": found},
        )

    # ------------------------------------------------------------------ dispatch
    def _extract(
        self,
        spec: FieldSpec,
        lines: list[TextLine],
        state: DocumentState,
        template: FormTemplate,
        vocab: list[Match],
    ) -> bool:
        if spec.kind == "yes_no":  # found by its Yes/No labels, not by one printed label
            return self._record(spec, self.marks.yes_no(spec, lines, state), state)
        label = self._find_label(spec, lines)
        if label is None:
            self.log.debug("label not found for %s", spec.primary_path)
            return False
        # A pixel reading for these kinds; every other kind is text read from the answer box.
        if spec.kind == "checkbox_right":
            reading = self.marks.checkbox_right(label, state)
        elif spec.kind == "title":
            region = self._answer_region(spec, label, template)
            reading = self.marks.title(label, region, lines, state)
        elif spec.kind == "signature":
            reading = self.marks.signature(label, state)
        else:
            return self._text(spec, label, lines, state, template, vocab)
        return self._record(spec, reading, state)

    def _record(self, spec: FieldSpec, reading: MarkReading, state: DocumentState) -> bool:
        """Raise a mark reading's doubt and propose its mark; whether a field was found."""
        if (doubt := reading.doubt) is not None:
            if doubt.where is not None:
                state.regions[spec.primary_path] = doubt.where
            self.issue(
                state,
                Severity.WARNING,
                doubt.code,
                doubt.message,
                spec.primary_path,
                reviewable=True,
            )
        if (mark := reading.mark) is not None:
            self._propose(
                state,
                spec,
                mark.value,
                confidence=mark.confidence,
                raw=mark.raw,
                page=mark.page,
                bbox=mark.bbox,
                notes=mark.notes,
            )
        return reading.found

    def _text(
        self,
        spec: FieldSpec,
        label: TextLine,
        lines: list[TextLine],
        state: DocumentState,
        template: FormTemplate,
        vocab: list[Match],
    ) -> bool:
        """Text written in the answer box beside or under the printed label."""
        region = self._answer_region(spec, label, template)
        for path in spec.path:
            state.regions[path] = (label.page, region)
        values = [
            ln
            for ln in lines
            if ln.page == label.page
            and ln is not label
            and region.contains_center_of(ln.bbox)
            and self._fits(ln, region, template)
            and not any(m.matches(ln.squashed) for m in vocab)
        ]
        if not values:
            if spec.null_if_blank:
                self._propose(
                    state,
                    spec,
                    None,
                    confidence=BLANK_BOX_CONFIDENCE,
                    page=label.page,
                    bbox=region,
                    notes=["blank box"],
                )
            return False
        values.sort(key=lambda ln: (round(ln.bbox.cy, 2), ln.bbox.x0))
        joiner = "" if spec.kind == "digits" else " "
        raw = joiner.join(ln.text for ln in values)
        conf = min(ln.confidence for ln in values)
        ink = BBox(
            min(ln.bbox.x0 for ln in values),
            min(ln.bbox.y0 for ln in values),
            max(ln.bbox.x1 for ln in values),
            max(ln.bbox.y1 for ln in values),
        )
        self._propose(state, spec, raw, confidence=conf, raw=raw, page=label.page, bbox=ink)
        return True

    # ------------------------------------------------------------------ geometry
    @staticmethod
    def _find_label(spec: FieldSpec, lines: list[TextLine]) -> TextLine | None:
        match = spec.label_match
        hits = [ln for ln in lines if match.matches(ln.squashed)]
        return hits[spec.occurrence] if len(hits) > spec.occurrence else None

    @staticmethod
    def _fits(line: TextLine, region: BBox, template: FormTemplate) -> bool:
        """Answers sit inside their box; full-width printed paragraphs do not."""
        tol = template.defaults.column_tolerance
        return (
            len(line.text) <= template.defaults.max_answer_chars
            and line.bbox.x0 >= region.x0 - tol
            and line.bbox.x1 <= region.x1 + tol
        )

    @staticmethod
    def _column(spec: FieldSpec, template: FormTemplate) -> tuple[float, float]:
        split = template.defaults.column_split
        return {"left": (0.0, split), "right": (split, 1.0), "full": (0.0, 1.0)}[spec.column]

    def _answer_region(self, spec: FieldSpec, label: TextLine, template: FormTemplate) -> BBox:
        if spec.kind == "text_right":
            half = max(label.bbox.height, template.defaults.min_line_half_height)
            return BBox(
                max(label.bbox.x1, template.defaults.column_split),
                label.bbox.cy - half,
                1.0,
                label.bbox.cy + half,
            )
        col_x0, col_x1 = self._column(spec, template)
        height = spec.height or template.defaults.value_height
        x0 = max(col_x0, label.bbox.x0 - template.defaults.label_indent)
        overlap = template.defaults.label_overlap
        return BBox(x0, label.bbox.y1 - overlap, col_x1, label.bbox.y1 + height)

    # ------------------------------------------------------------------ derived rules
    def _derive(self, spec: FieldSpec, state: DocumentState) -> bool:
        """A field computed by a named rule (``rule:`` in the template) from other evidence."""
        rule = derived_rule(spec.rule or "")
        if rule is None:
            raise ValueError(f"{spec.primary_path}: unknown derived rule {spec.rule!r}")
        derived = rule(spec, state)
        if derived is None:
            return False
        self._propose(
            state, spec, derived.value, confidence=derived.confidence, notes=[derived.note]
        )
        return True

    # ------------------------------------------------------------------ helpers
    def _propose(
        self,
        state: DocumentState,
        spec: FieldSpec,
        value: object,
        *,
        confidence: float,
        raw: str | None = None,
        page: int | None = None,
        bbox: BBox | None = None,
        notes: Sequence[str] = (),
    ) -> None:
        """A candidate for every path of ``spec``, located at ``bbox`` on ``page`` if given."""
        for path in spec.path:
            if page is not None and bbox is not None:
                state.regions.setdefault(path, (page, bbox))
            state.propose(
                FieldCandidate(
                    path=path,
                    value=value,
                    confidence=float(confidence),
                    source=self.name,
                    raw=raw,
                    page=page,
                    bbox=bbox,
                    notes=list(notes),
                    kind=spec.normalize,
                )
            )
