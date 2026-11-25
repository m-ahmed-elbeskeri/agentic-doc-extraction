"""The rules extractor's pixel readings on synthetic pages: tick boxes and struck-out titles.

Printed ink is neutral grey and pen ink blue-shifted, as on the scans (see test_marks.py).
"""

from __future__ import annotations

import numpy as np

from agentic_extractor.agents import RulesExtractionAgent
from agentic_extractor.core.records import BBox, IssueCode, TextLine, TextSource
from agentic_extractor.core.state import DocumentState
from agentic_extractor.core.template import FieldSpec
from agentic_extractor.reading.rules_marks import MarkReaders
from tests.conftest import issue_codes, make_state

PRINT = (60, 60, 60)
PEN = (95, 98, 125)
H, W = 1000, 1000


def _page() -> np.ndarray:
    return np.full((H, W, 3), 250, dtype=np.uint8)


def _stroke(img: np.ndarray, x0: float, y0: float, x1: float, y1: float, t: int = 3) -> None:
    """A pen stroke between two points given as fractions of the page."""
    n = int(max(abs(x1 - x0) * W, abs(y1 - y0) * H)) + 1
    for x, y in zip(np.linspace(x0 * W, x1 * W, n), np.linspace(y0 * H, y1 * H, n), strict=True):
        img[int(y) - t : int(y) + t, int(x) - t : int(x) + t] = PEN


def _line(text: str, x0: float, y0: float, x1: float, y1: float) -> TextLine:
    return TextLine(text, BBox(x0, y0, x1, y1), 0.95, 1, TextSource.OCR)


def _tick_left_of(img: np.ndarray, label: TextLine) -> None:
    """A tick in the box just left of a Yes/No label."""
    x, cy = label.bbox.x0, label.bbox.cy
    _stroke(img, x - 0.04, cy, x - 0.025, cy + 0.012)
    _stroke(img, x - 0.025, cy + 0.012, x - 0.008, cy - 0.014)


def _yes_no_spec(state: DocumentState) -> FieldSpec:
    """The template's yes/no question without a row label (Yes, if yes / No, if no)."""
    return next(f for f in state.template.fields if f.kind == "yes_no" and not f.row_of)


def _yes_no_state(tick_yes: bool, tick_no: bool) -> tuple[DocumentState, FieldSpec, list[TextLine]]:
    state = make_state(pages=1)
    img = _page()
    yes = _line("Yes, if yes", 0.30, 0.30, 0.40, 0.32)
    no = _line("No, if no", 0.60, 0.30, 0.70, 0.32)
    if tick_yes:
        _tick_left_of(img, yes)
    if tick_no:
        _tick_left_of(img, no)
    state.pages[0].image = img
    return state, _yes_no_spec(state), [yes, no]


def _yes_no(spec: FieldSpec, lines: list[TextLine], state: DocumentState) -> bool:
    """The agent reading a yes/no question and recording what its mark reader found."""
    agent = RulesExtractionAgent()
    return agent._record(spec, agent.marks.yes_no(spec, lines, state), state)


def _strike_through(spec: FieldSpec, line: TextLine, state: DocumentState) -> bool:
    agent = RulesExtractionAgent()
    return agent._record(spec, agent.marks.title_by_strike_through(line, state), state)


def test_a_ticked_yes_box_reads_as_yes() -> None:
    state, spec, lines = _yes_no_state(tick_yes=True, tick_no=False)
    assert _yes_no(spec, lines, state)
    assert state.candidates[spec.primary_path].value is True
    assert not state.issues


def test_both_boxes_ticked_is_flagged_for_review() -> None:
    state, spec, lines = _yes_no_state(tick_yes=True, tick_no=True)
    reading = MarkReaders().yes_no(spec, lines, state)
    assert reading.doubt is not None and reading.doubt.code == IssueCode.BOTH_BOXES_TICKED
    assert not state.issues and not state.candidates  # a reader only reads
    assert _yes_no(spec, lines, state)
    assert issue_codes(state)["BOTH_BOXES_TICKED"] == {spec.primary_path}
    assert state.candidates[spec.primary_path].confidence == 0.4


def test_an_unanswered_question_proposes_nothing() -> None:
    state, spec, lines = _yes_no_state(tick_yes=False, tick_no=False)
    assert not _yes_no(spec, lines, state)
    assert spec.primary_path not in state.candidates


def _options(struck: set[str]) -> tuple[DocumentState, FieldSpec, TextLine]:
    """The printed title options on one line, with a pen stroke through each of ``struck``."""
    state = make_state(pages=1)
    img = _page()
    line = _line("Dr Mr Mrs Miss Ms Other", 0.10, 0.45, 0.90, 0.48)
    width = line.bbox.x1 - line.bbox.x0
    for option in state.template.title_options:
        a, b = (line.bbox.x0 + width * s for s in option.span)
        for k in np.arange(a, b, 0.012):  # printed glyphs: grey bars
            img[452:476, int(k * W) : int(k * W) + 4] = PRINT
        if option.value in struck:
            _stroke(img, a - 0.005, 0.478, b + 0.005, 0.452, t=2)
    state.pages[0].image = img
    spec = next(f for f in state.template.fields if f.kind == "title")
    return state, spec, line


def test_the_one_title_left_unstruck_is_the_answer() -> None:
    state, spec, line = _options(struck={"Dr", "Mr", "Mrs", "Ms", "Other"})
    assert _strike_through(spec, line, state)
    assert state.candidates[spec.primary_path].value == "Miss"


def test_two_titles_left_unstruck_are_flagged_as_ambiguous() -> None:
    state, spec, line = _options(struck={"Dr", "Mr", "Mrs", "Other"})
    assert not _strike_through(spec, line, state)
    assert issue_codes(state)["TITLE_AMBIGUOUS"] == {spec.primary_path}


def test_an_ambiguous_title_can_be_shown_to_a_reviewer() -> None:
    """Reviewable means a model can be shown it: the options line is recorded as its place."""

    state, spec, line = _options(struck={"Dr", "Mr", "Mrs", "Other"})
    _strike_through(spec, line, state)
    assert state.location(spec.primary_path) == (line.page, line.bbox)
