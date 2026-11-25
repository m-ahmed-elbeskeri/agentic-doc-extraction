"""The rules extractor's pen-mark readers on small synthetic pages: signatures, struck titles."""

from __future__ import annotations

import numpy as np

from agentic_extractor.core.records import BBox, Page, TextLine, TextSource
from agentic_extractor.core.state import DocumentState
from agentic_extractor.reading.rules_marks import SIGNATURE_PRESENT, MarkReaders
from tests.conftest import make_state
from tests.unit.test_marks import PEN, PRINT, blank, draw_line

READERS = MarkReaders()


def on_page(image: np.ndarray) -> DocumentState:
    state = make_state()
    state.pages = [Page(number=1, image=image)]
    return state


def line(text: str, box: BBox) -> TextLine:
    return TextLine(text, box, 1.0, 1, TextSource.OCR)


def test_ink_under_a_signature_label_reads_as_signed() -> None:
    label = line("Signature", BBox(0.1, 0.30, 0.3, 0.34))
    page = blank(1000, 1000)
    assert READERS.signature(label, on_page(page)).blank  # nothing in the band: unsigned
    draw_line(page, 200, 352, 700, 372, PEN, t=4)  # a stroke in the band just below the label
    reading = READERS.signature(label, on_page(page))
    assert reading.found and reading.mark is not None
    assert reading.mark.value == SIGNATURE_PRESENT and reading.mark.confidence == 0.9


def options_page(struck: set[str], state: DocumentState) -> tuple[np.ndarray, TextLine]:
    """The printed title options at the template's spans, with ``struck`` crossed out."""
    image = blank(200, 1000)
    box = BBox(0.1, 0.45, 0.9, 0.55)
    for option in state.template.title_options:
        x0, x1 = (100 + int(f * 800) for f in option.span)
        for k in range(x0, x1 - 4, 12):  # glyph-like grey strokes
            image[90:110, k : k + 4] = PRINT
        if option.value in struck:
            draw_line(image, x0 - 5, 120, x1, 80, PEN)
    return image, line("Dr Mr Mrs Miss Ms Other", box)


def test_the_one_title_left_unstruck_is_read() -> None:
    state = make_state()
    others = {o.value for o in state.template.title_options} - {"Miss"}
    image, options = options_page(others, state)
    state.pages = [Page(number=1, image=image)]
    reading = READERS.title_by_strike_through(options, state)
    assert reading.mark is not None and reading.mark.value == "Miss"
    assert reading.doubt is None


def test_no_strike_through_reads_as_no_title() -> None:
    state = make_state()
    image, options = options_page(set(), state)
    state.pages = [Page(number=1, image=image)]
    reading = READERS.title_by_strike_through(options, state)
    assert reading.mark is None and reading.doubt is None
