"""Rule-based extraction agent: label-anchored regions + pixel checks, driven by the template.

For each template field it finds the printed label inside the right section, derives the
answer region relative to that label, and reads it (OCR text, tick-box ink, strike-throughs
or signature ink). It never guesses: a blank region yields no candidate (or an explicit
``None`` for nullable fields), and every candidate records its page, region and evidence.
"""

from __future__ import annotations

import difflib

from agentic_extractor import vision
from agentic_extractor.agents.base import Agent
from agentic_extractor.state import DocumentState
from agentic_extractor.template import FieldSpec, FormTemplate, Match
from agentic_extractor.types import BBox, FieldCandidate, Severity, TextLine, squash

SIGNATURE_PRESENT = "[signature present]"
_OPTIONS_SQUASHED = "drmrmrsmissmsother"


class RulesExtractionAgent(Agent):
    name = "rules_extractor"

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
        state.send(
            self.name,
            "normalizer",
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
        if spec.kind == "yes_no":
            return self._yes_no(spec, lines, state)
        label = self._find_label(spec, lines)
        if label is None:
            self.log.debug("label not found for %s", spec.primary_path)
            return False
        if spec.kind == "checkbox_right":
            return self._checkbox_right(spec, label, state)
        if spec.kind == "title":
            return self._title(spec, label, lines, state, template)
        if spec.kind == "signature":
            return self._signature(spec, label, state, template)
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
                self._propose(state, spec, None, 0.9, None, label.page, region, ["blank box"])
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
        self._propose(state, spec, raw, conf, raw, label.page, ink, [])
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
            half = max(label.bbox.height, 0.012)
            return BBox(
                max(label.bbox.x1, template.defaults.column_split),
                label.bbox.cy - half,
                1.0,
                label.bbox.cy + half,
            )
        col_x0, col_x1 = self._column(spec, template)
        height = spec.height or template.defaults.value_height
        x0 = max(col_x0, label.bbox.x0 - template.defaults.label_indent)
        return BBox(x0, label.bbox.y1 - 0.002, col_x1, label.bbox.y1 + height)

    # ------------------------------------------------------------------ kinds
    def _checkbox_right(self, spec: FieldSpec, label: TextLine, state: DocumentState) -> bool:
        page = state.page(label.page)
        box = BBox(
            label.bbox.x1 + 0.004,
            label.bbox.cy - 0.018,
            label.bbox.x1 + 0.07,
            label.bbox.cy + 0.018,
        )
        reading = vision.read_checkbox(page.image, box, state.settings.vision)
        self._propose(
            state,
            spec,
            reading.ticked,
            reading.confidence,
            f"ink={reading.ink:.4f}",
            label.page,
            box,
            [f"tick-box ink ratio {reading.ink:.4f}"],
        )
        return True

    def _yes_no(self, spec: FieldSpec, lines: list[TextLine], state: DocumentState) -> bool:
        assert spec.yes_label and spec.no_label
        pool = lines
        if spec.row_of:
            row = next((ln for ln in lines if spec.is_row_label(ln.squashed)), None)
            if row is None:
                return False
            pool = [
                ln
                for ln in lines
                if ln.page == row.page and row.bbox.y0 - 0.015 <= ln.bbox.cy <= row.bbox.y1 + 0.03
            ]
        yes_hits = [ln for ln in pool if spec.yes_label.matches(ln.squashed)]
        if len(yes_hits) <= spec.occurrence:
            return False
        yes = yes_hits[spec.occurrence]
        no_hits = [ln for ln in pool if spec.no_label.matches(ln.squashed) and ln.page == yes.page]
        no = min(no_hits, key=lambda ln: abs(ln.bbox.cy - yes.bbox.cy), default=None)
        page = state.page(yes.page)
        cfg = state.settings.vision

        def box_left_of(line: TextLine) -> BBox:
            return BBox(
                line.bbox.x0 - 0.05,
                line.bbox.cy - 0.018,
                line.bbox.x0 - 0.002,
                line.bbox.cy + 0.018,
            )

        yes_read = vision.read_checkbox(page.image, box_left_of(yes), cfg)
        no_read = vision.read_checkbox(page.image, box_left_of(no), cfg) if no else None
        evidence = f"yes_ink={yes_read.ink:.4f} no_ink={no_read.ink if no_read else 0:.4f}"
        region = BBox(yes.bbox.x0 - 0.05, yes.bbox.y0, (no or yes).bbox.x1, (no or yes).bbox.y1)
        if yes_read.ticked and no_read and no_read.ticked:
            value = yes_read.ink >= no_read.ink
            self.issue(
                state,
                Severity.WARNING,
                "BOTH_BOXES_TICKED",
                f"both Yes and No look ticked ({evidence})",
                spec.primary_path,
                reviewable=True,
            )
            self._propose(state, spec, value, 0.4, evidence, yes.page, region, [evidence])
            return True
        if yes_read.ticked or (no_read and no_read.ticked):
            conf = min(yes_read.confidence, no_read.confidence if no_read else 1.0)
            self._propose(
                state, spec, yes_read.ticked, conf, evidence, yes.page, region, [evidence]
            )
            return True
        return False  # unanswered

    def _title(
        self,
        spec: FieldSpec,
        label: TextLine,
        lines: list[TextLine],
        state: DocumentState,
        template: FormTemplate,
    ) -> bool:
        region = self._answer_region(spec, label, template)
        in_region = [
            ln
            for ln in lines
            if ln.page == label.page and ln is not label and region.contains_center_of(ln.bbox)
        ]
        options = {squash(o.value): o.value for o in template.title_options}
        options_line = max(
            in_region,
            key=lambda ln: difflib.SequenceMatcher(None, ln.squashed, _OPTIONS_SQUASHED).ratio(),
            default=None,
        )
        if options_line is not None and (
            difflib.SequenceMatcher(None, options_line.squashed, _OPTIONS_SQUASHED).ratio() < 0.6
        ):
            options_line = None
        # 1) A typed/handwritten value next to the options (digital forms).
        for ln in in_region:
            if ln is not options_line and ln.squashed in options:
                self._propose(
                    state,
                    spec,
                    options[ln.squashed],
                    ln.confidence,
                    ln.text,
                    ln.page,
                    ln.bbox,
                    ["value written beside the options"],
                )
                return True
        # 2) Strike-through detection on the printed options line (scanned forms).
        if options_line is None:
            return False
        page = state.page(options_line.page)
        reading = vision.read_struck_title(
            page.image, options_line.bbox, list(template.title_options), state.settings.vision
        )
        scores = ", ".join(f"{k}={v:.4f}" for k, v in reading.scores.items())
        if reading.value is None:
            if "ambiguous" in reading.reason:
                self.issue(
                    state,
                    Severity.WARNING,
                    "TITLE_AMBIGUOUS",
                    f"could not tell which title was kept ({reading.reason}; {scores})",
                    spec.primary_path,
                    reviewable=True,
                )
            return False
        self._propose(
            state,
            spec,
            reading.value,
            reading.confidence,
            options_line.text,
            options_line.page,
            options_line.bbox,
            [f"kept option by strike-through analysis: {reading.reason}", scores],
        )
        return True

    def _signature(
        self, spec: FieldSpec, label: TextLine, state: DocumentState, template: FormTemplate
    ) -> bool:
        page = state.page(label.page)
        box = BBox(0.06, label.bbox.y1 + 0.004, 0.94, label.bbox.y1 + 0.04)
        ink = vision.ink_ratio(page.image, box, state.settings.vision)
        present = ink >= state.settings.vision.signature_min_ink
        conf = 0.9 if abs(ink - state.settings.vision.signature_min_ink) > 0.002 else 0.6
        value = SIGNATURE_PRESENT if present else None
        self._propose(
            state,
            spec,
            value,
            conf,
            f"ink={ink:.4f}",
            label.page,
            box,
            [f"signature box ink ratio {ink:.4f}", "blank" if not present else "signed"],
        )
        return present

    # ------------------------------------------------------------------ derived rules
    def _derive(self, spec: FieldSpec, state: DocumentState) -> bool:
        if spec.rule == "attachment_present":
            keywords = [str(k) for k in spec.rule_args.get("keywords", [])]
            extra_pages = [p for p in state.pages if p.number not in state.form_pages]
            hit = any(
                any(k in ln.squashed for k in keywords) for p in extra_pages for ln in p.lines
            )
            note = f"{len(extra_pages)} non-form page(s) attached" + (
                ", one mentions trust registration" if hit else ""
            )
            self._propose(state, spec, hit, 0.9, None, None, None, [note])
            return True
        if spec.rule == "declaration_completed":
            evidence = [str(k) for k in spec.rule_args.get("evidence", [])]
            text = " ".join(ln.squashed for ln in state.all_lines())
            if not any(k in text for k in evidence):
                return False
            completed = any(
                state.value(f"data_privacy_statement.trustee_signatures[{i}].{part}")
                for i in range(2)
                for part in ("name", "date", "signature")
            )
            self._propose(
                state,
                spec,
                completed,
                0.85,
                None,
                None,
                None,
                [
                    "inferred: declaration wording present and "
                    + (
                        "a trustee completed the signature block"
                        if completed
                        else "no trustee completed the signature block"
                    )
                ],
            )
            return True
        raise ValueError(f"unknown derived rule {spec.rule!r}")

    # ------------------------------------------------------------------ helpers
    def _propose(
        self,
        state: DocumentState,
        spec: FieldSpec,
        value: object,
        confidence: float,
        raw: str | None,
        page: int | None,
        bbox: BBox | None,
        notes: list[str],
    ) -> None:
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
