"""Reading pen marks for the rules extractor: tick boxes, struck-out titles, signatures.

These answers are not text, so OCR cannot read them; they are read from the pixels around a
printed label (see :mod:`agentic_extractor.reading.marks`). Each reader returns a
:class:`MarkReading` (the value read, where, how sure, and any doubt to raise); the rules
extractor records it.
"""

from __future__ import annotations

import difflib
from dataclasses import dataclass

from agentic_extractor.core.records import BBox, IssueCode, TextLine, squash
from agentic_extractor.core.state import DocumentState
from agentic_extractor.core.template import FieldSpec, FormTemplate
from agentic_extractor.reading import marks

SIGNATURE_PRESENT = "[signature present]"

# Where each box is on the page is the form's (``template.defaults``); these are not.
_OPTIONS_MIN_LIKENESS = 0.6  # how alike a line must be to the printed title options
_SIGNATURE_UNSURE_INK = 0.002  # ink this close to the threshold gives a low-confidence answer
BOTH_TICKED_CONFIDENCE = 0.4  # both Yes and No look ticked: the inkier one, doubtfully
SIGNATURE_CONFIDENCE, SIGNATURE_UNSURE_CONFIDENCE = 0.9, 0.6  # ink clearly past the bar, or near it


@dataclass(frozen=True, slots=True)
class Mark:
    """A value read from a pen mark, and where."""

    value: object
    confidence: float
    page: int
    bbox: BBox
    raw: str | None = None
    notes: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Doubt:
    """A warning a reading raises, which a reviewer shown the crop may settle. ``where`` locates
    the field for the reviewer when no mark does."""

    code: IssueCode
    message: str
    where: tuple[int, BBox] | None = None


@dataclass(frozen=True, slots=True)
class MarkReading:
    """What a reader made of a field: a mark to propose, a doubt to raise, either or neither."""

    mark: Mark | None = None
    doubt: Doubt | None = None
    blank: bool = False  # the mark reads as nothing there (an unsigned box): not a found field

    @property
    def found(self) -> bool:
        return self.mark is not None and not self.blank


NOTHING = MarkReading()


class MarkReaders:
    """Readers for answers given by a pen mark rather than by text."""

    def checkbox_right(self, label: TextLine, state: DocumentState) -> MarkReading:
        """A tick box right of its printed label."""
        page = state.page(label.page)
        g = state.template.defaults
        box = BBox(
            label.bbox.x1 + g.box_right_gap,
            label.bbox.cy - g.box_half_height,
            label.bbox.x1 + g.box_right_reach,
            label.bbox.cy + g.box_half_height,
        )
        reading = marks.read_checkbox(page.image, box, state.settings.marks)
        mark = Mark(
            reading.ticked,
            reading.confidence,
            label.page,
            box,
            raw=f"ink={reading.ink:.4f}",
            notes=(f"tick-box ink ratio {reading.ink:.4f}",),
        )
        return MarkReading(mark)

    def yes_no(self, spec: FieldSpec, lines: list[TextLine], state: DocumentState) -> MarkReading:
        """A question answered by ticking the box left of its Yes or its No."""
        yes_label, no_label = spec.yes_no_labels
        g = state.template.defaults
        pool = lines
        if spec.row_of:
            row = next((ln for ln in lines if spec.is_row_label(ln.squashed)), None)
            if row is None:
                return NOTHING
            pool = [
                ln
                for ln in lines
                if ln.page == row.page
                and row.bbox.y0 - g.row_above <= ln.bbox.cy <= row.bbox.y1 + g.row_below
            ]
        yes_hits = [ln for ln in pool if yes_label.matches(ln.squashed)]
        if len(yes_hits) <= spec.occurrence:
            return NOTHING
        yes = yes_hits[spec.occurrence]
        no_hits = [ln for ln in pool if no_label.matches(ln.squashed) and ln.page == yes.page]
        no = min(no_hits, key=lambda ln: abs(ln.bbox.cy - yes.bbox.cy), default=None)
        page = state.page(yes.page)
        cfg = state.settings.marks

        def box_left_of(line: TextLine) -> BBox:
            return BBox(
                line.bbox.x0 - g.box_left_reach,
                line.bbox.cy - g.box_half_height,
                line.bbox.x0 - g.box_left_gap,
                line.bbox.cy + g.box_half_height,
            )

        yes_read = marks.read_checkbox(page.image, box_left_of(yes), cfg)
        no_read = marks.read_checkbox(page.image, box_left_of(no), cfg) if no else None
        evidence = f"yes_ink={yes_read.ink:.4f} no_ink={no_read.ink if no_read else 0:.4f}"
        last = no or yes
        region = BBox(yes.bbox.x0 - g.box_left_reach, yes.bbox.y0, last.bbox.x1, last.bbox.y1)
        if yes_read.ticked and no_read and no_read.ticked:
            value = yes_read.ink >= no_read.ink
            mark = Mark(
                value, BOTH_TICKED_CONFIDENCE, yes.page, region, raw=evidence, notes=(evidence,)
            )
            doubt = Doubt(IssueCode.BOTH_BOXES_TICKED, f"both Yes and No look ticked ({evidence})")
            return MarkReading(mark, doubt)
        if yes_read.ticked or (no_read and no_read.ticked):
            conf = min(yes_read.confidence, no_read.confidence if no_read else 1.0)
            mark = Mark(yes_read.ticked, conf, yes.page, region, raw=evidence, notes=(evidence,))
            return MarkReading(mark)
        return NOTHING  # unanswered

    def title(
        self, label: TextLine, region: BBox, lines: list[TextLine], state: DocumentState
    ) -> MarkReading:
        """A title is either written beside the printed options (digital forms) or chosen by
        striking out the others (scanned forms). ``region`` is the label's answer region."""
        template = state.template
        in_region = [
            ln
            for ln in lines
            if ln.page == label.page and ln is not label and region.contains_center_of(ln.bbox)
        ]
        options_line = _options_line(in_region, template)
        options = {squash(o.value): o.value for o in template.title_options}
        for ln in in_region:
            if ln is not options_line and ln.squashed in options:
                mark = Mark(
                    options[ln.squashed],
                    ln.confidence,
                    ln.page,
                    ln.bbox,
                    raw=ln.text,
                    notes=("value written beside the options",),
                )
                return MarkReading(mark)
        if options_line is None:
            return NOTHING
        return self.title_by_strike_through(options_line, state)

    def title_by_strike_through(self, options_line: TextLine, state: DocumentState) -> MarkReading:
        """The one printed option left un-struck on a scanned form."""
        page = state.page(options_line.page)
        reading = marks.read_struck_title(
            page.image,
            options_line.bbox,
            list(state.template.title_options),
            state.settings.marks,
        )
        scores = ", ".join(f"{k}={v:.4f}" for k, v in reading.scores.items())
        if reading.value is None:
            if not reading.ambiguous:
                return NOTHING
            # Where the options are, so a reviewer can be shown them: nothing else locates a
            # field that has no candidate.
            doubt = Doubt(
                IssueCode.TITLE_AMBIGUOUS,
                f"could not tell which title was kept ({reading.reason}; {scores})",
                where=(options_line.page, options_line.bbox),
            )
            return MarkReading(doubt=doubt)
        mark = Mark(
            reading.value,
            reading.confidence,
            options_line.page,
            options_line.bbox,
            raw=options_line.text,
            notes=(f"kept option by strike-through analysis: {reading.reason}", scores),
        )
        return MarkReading(mark)

    def signature(self, label: TextLine, state: DocumentState) -> MarkReading:
        """Ink in the signature band under its label; a blank band reads as no signature."""
        page = state.page(label.page)
        g = state.template.defaults
        box = BBox(
            g.signature_margin,
            label.bbox.y1 + g.signature_top,
            1.0 - g.signature_margin,
            label.bbox.y1 + g.signature_bottom,
        )
        threshold = state.settings.marks.signature_min_ink
        ink = marks.ink_ratio(page.image, box, state.settings.marks)
        present = ink >= threshold
        clear = abs(ink - threshold) > _SIGNATURE_UNSURE_INK
        conf = SIGNATURE_CONFIDENCE if clear else SIGNATURE_UNSURE_CONFIDENCE
        mark = Mark(
            SIGNATURE_PRESENT if present else None,
            conf,
            label.page,
            box,
            raw=f"ink={ink:.4f}",
            notes=(f"signature box ink ratio {ink:.4f}", "blank" if not present else "signed"),
        )
        return MarkReading(mark, blank=not present)


def _options_line(lines: list[TextLine], template: FormTemplate) -> TextLine | None:
    """The printed line of title options ("Dr Mr Mrs Miss Ms Other") among ``lines``, if one
    reads like the template's options."""
    printed = "".join(squash(o.value) for o in template.title_options)

    def likeness(ln: TextLine) -> float:
        return difflib.SequenceMatcher(None, ln.squashed, printed).ratio()

    best = max(lines, key=likeness, default=None)
    return best if best is not None and likeness(best) >= _OPTIONS_MIN_LIKENESS else None
