"""Second, crop-level OCR reads of single answers.

Page-level OCR is tuned for layout (finding labels). An answer box cropped on its own and
recognised again at another resolution gives an independent reading of the same handwriting.
:class:`AnswerRegionReader` does that read for any agent that wants one: it pads the answer's
box, renders the page at ``ocr.reread_dpi``, OCRs the crop within the process-wide OCR budget
(cached on disk), and drops printed labels the crop caught.
"""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Iterator, Sequence
from pathlib import Path
from types import TracebackType
from typing import TypedDict

from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import BBox, FieldCandidate, RGBImage, squash
from agentic_extractor.core.state import DocumentState
from agentic_extractor.core.template import DEFAULTS, Defaults, FieldSpec, Match
from agentic_extractor.files import read_json_cache, write_json_atomic
from agentic_extractor.ocr_engines import OcrEngine, cache_key
from agentic_extractor.ocr_engines.budget import OCR_BUDGET
from agentic_extractor.reading.pdf import PdfDocument

# Template field kinds whose answers are free text worth reading twice.
TEXT_KINDS = frozenset({"text", "text_right", "digits"})


class RegionLine(TypedDict):
    """One line read from a crop (the on-disk cache format)."""

    text: str
    conf: float


def answer_region(box: BBox, g: Defaults = DEFAULTS) -> BBox:
    """The crop to re-read for an answer whose ink the first read found at ``box``."""
    pad_y = g.reread_pad_y_lines * box.height
    return BBox(
        max(0.0, box.x0 - g.reread_pad_x),
        max(0.0, box.y0 - pad_y),
        min(1.0, box.x1 + g.reread_pad_x),
        min(1.0, box.y1 + pad_y),
    )


def scanned_text_answers(state: DocumentState) -> Iterator[tuple[FieldSpec, FieldCandidate]]:
    """Text candidates read from scanned pages (digital pages have exact text already)."""
    scanned = {p.number for p in state.pages if not p.has_text_layer}
    for spec in state.template.fields:
        if spec.kind not in TEXT_KINDS:
            continue
        for path in spec.path:
            cand = state.candidates.get(path)
            if cand is not None and cand.page in scanned:
                yield spec, cand


class AnswerRegionReader:
    """Reads answer regions of one PDF again. Use as a context manager (it holds the PDF open).

    :meth:`read_answer` is safe to call from several threads at once.
    """

    def __init__(
        self,
        config: OcrConfig,
        engine: OcrEngine,
        source: Path,
        labels: Sequence[Match],
        geometry: Defaults = DEFAULTS,  # the form's: how far past the ink a crop reaches
    ) -> None:
        self.config = config
        self.geometry = geometry
        self.engine = engine
        self.labels = list(labels)
        data = source.read_bytes()
        self.file_hash = hashlib.sha256(data).hexdigest()
        self._doc = PdfDocument(data)
        self._pages: dict[int, RGBImage] = {}
        # Each page is rendered once, however many threads want it at the same time. (PyMuPDF
        # itself is not thread-safe at all; pdf.py serialises every call into it, process-wide.)
        self._render_lock = threading.Lock()

    def __enter__(self) -> AnswerRegionReader:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()

    def close(self) -> None:
        self._doc.close()

    # ------------------------------------------------------------------ reading
    def read_answer(self, page: int, box: BBox) -> list[RegionLine]:
        """The answer at ``box`` read again, without printed labels."""
        return self.answer_lines(self.read(page, answer_region(box, self.geometry)))

    def read(self, page: int, region: BBox) -> list[RegionLine]:
        """Every line OCR finds in ``region`` of ``page``, top to bottom (cached)."""
        cache_file = self.cache_file(page, region)
        cached: list[RegionLine] | None = read_json_cache(cache_file)
        if cached is not None:
            return cached
        image = self._page_image(page)
        x0, y0, x1, y1 = region.to_pixels(image.shape[1], image.shape[0])
        crop = image[y0:y1, x0:x1].copy()
        lines: list[RegionLine] = []
        if crop.size:
            with OCR_BUDGET.slot(self.config.workers):
                found = self.engine.recognize(crop)
            in_order = sorted(found, key=lambda r: (round(r.y0 / 20), r.x0))
            lines = [{"text": r.text, "conf": r.confidence} for r in in_order]
        if cache_file:
            write_json_atomic(cache_file, lines)
        return lines

    def answer_lines(self, lines: list[RegionLine]) -> list[RegionLine]:
        """``lines`` without the printed labels a crop catches at its edges."""
        return [ln for ln in lines if not any(m.matches(squash(ln["text"])) for m in self.labels)]

    # ------------------------------------------------------------------ internals
    def _page_image(self, page: int) -> RGBImage:
        with self._render_lock:
            if page not in self._pages:
                self._pages[page] = self._doc.render(page, self.config.reread_dpi)
            return self._pages[page]

    def cache_file(self, page: int, region: BBox) -> Path | None:
        if not self.config.cache_dir:
            return None
        digest = cache_key(
            self.engine, self.file_hash, page, region.as_list(), self.config.reread_dpi
        )
        return Path(self.config.cache_dir) / "regions" / f"{digest}.json"
