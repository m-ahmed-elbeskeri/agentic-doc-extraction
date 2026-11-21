"""The cross-check agent: a second OCR read that doubts values but never changes them."""

from __future__ import annotations

import copy
from typing import Any

from agentic_extractor import ExtractionPipeline
from agentic_extractor.agents import OcrCrossCheckAgent
from agentic_extractor.config import Settings
from agentic_extractor.core.records import RGBImage
from agentic_extractor.ocr_engines.base import OcrEngine, RawLine


class SaysEngine(OcrEngine):
    """Reads every crop as the same text."""

    name = "fake"

    def __init__(self, text: str) -> None:
        self.text = text
        self.calls = 0

    def recognize(self, image: RGBImage) -> list[RawLine]:
        self.calls += 1
        return [RawLine(self.text, 0, 0, image.shape[1], image.shape[0], 0.9)]


def _as_scanned(settings: Settings, small_pdf: Any) -> Any:
    settings.ocr.cache_dir = None
    state = ExtractionPipeline(settings).run(small_pdf).state
    for page in state.pages:  # the digital form, treated as if it had been scanned
        page.has_text_layer = False
    return state


def test_disagreeing_second_read_queues_the_field_without_changing_it(
    settings: Settings, small_pdf: Any
) -> None:
    state = _as_scanned(settings, small_pdf)
    before = copy.deepcopy({p: c.value for p, c in state.candidates.items()})
    engine = SaysEngine("zzzz qqqq")
    OcrCrossCheckAgent(settings.ocr, engine)(state)
    doubts = [i for i in state.issues if i.code == "OCR_DISAGREES"]
    assert engine.calls > 3 and len(doubts) == engine.calls  # every re-read disagreed
    assert all(i.reviewable and i.path for i in doubts)
    assert {p: c.value for p, c in state.candidates.items()} == before  # values untouched
    msg = state.messages[-1]
    assert msg.sender == "ocr_cross_check" and msg.payload["disagree"] == len(doubts)


def test_agreeing_second_read_raises_nothing(settings: Settings, small_pdf: Any) -> None:
    state = _as_scanned(settings, small_pdf)
    surname = state.candidates["donor_details.surname"]
    engine = SaysEngine(str(surname.value))
    OcrCrossCheckAgent(settings.ocr, engine)(state)
    flagged = {i.path for i in state.issues if i.code == "OCR_DISAGREES"}
    assert "donor_details.surname" not in flagged
