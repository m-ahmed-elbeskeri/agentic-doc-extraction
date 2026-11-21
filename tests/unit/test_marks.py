"""Vision heuristics on synthetic images (printed = neutral grey, pen = blue-shifted)."""

from __future__ import annotations

import numpy as np

from agentic_extractor.config import MarksConfig
from agentic_extractor.core.records import BBox
from agentic_extractor.core.template import TitleOption
from agentic_extractor.reading.marks import read_checkbox, read_struck_title, to_png

CFG = MarksConfig()
PRINT = (60, 60, 60)
PEN = (95, 98, 125)  # B - R = 30


def blank(h: int = 200, w: int = 1000) -> np.ndarray:
    return np.full((h, w, 3), 250, dtype=np.uint8)


def draw_line(
    img: np.ndarray, x0: int, y0: int, x1: int, y1: int, color: tuple[int, int, int], t: int = 2
) -> None:
    n = max(abs(x1 - x0), abs(y1 - y0)) + 1
    for x, y in zip(np.linspace(x0, x1, n), np.linspace(y0, y1, n), strict=True):
        img[int(y) - t : int(y) + t, int(x) - t : int(x) + t] = color


def test_checkbox_ticked_vs_empty() -> None:
    img = blank()
    box = BBox(0.1, 0.2, 0.2, 0.8)
    assert not read_checkbox(img, box, CFG).ticked
    draw_line(img, 110, 110, 140, 150, PEN)
    draw_line(img, 140, 150, 190, 50, PEN)
    reading = read_checkbox(img, box, CFG)
    assert reading.ticked and reading.confidence > 0.9


OPTIONS = [
    TitleOption(value=v, span=(i / 6, (i + 0.7) / 6))
    for i, v in enumerate(["Dr", "Mr", "Mrs", "Miss", "Ms", "Other"])
]


def options_line(struck: set[int]) -> tuple[np.ndarray, BBox]:
    img = blank()
    for i in range(6):  # "printed" option words as grey bars of glyph-like strokes
        x0 = 100 + i * 133
        for k in range(0, 70, 12):
            img[90:110, x0 + k : x0 + k + 4] = PRINT
        if i in struck:
            draw_line(img, x0 - 5, 120, x0 + 80, 80, PEN)
    return img, BBox(0.1, 0.45, 0.9, 0.55)


def test_struck_title_returns_the_unstruck_option() -> None:
    img, line = options_line(struck={0, 1, 2, 4, 5})
    reading = read_struck_title(img, line, OPTIONS, CFG)
    assert reading.value == "Miss"
    assert reading.confidence > 0.8


def test_no_strikes_means_no_title() -> None:
    img, line = options_line(struck=set())
    assert read_struck_title(img, line, OPTIONS, CFG).value is None


def test_png_encoding_downscales() -> None:
    png = to_png(blank(400, 2000), max_side=500)
    assert png.startswith(b"\x89PNG")
    from io import BytesIO

    from PIL import Image

    assert max(Image.open(BytesIO(png)).size) == 500
