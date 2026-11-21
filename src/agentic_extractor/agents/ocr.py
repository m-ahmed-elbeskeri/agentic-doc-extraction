"""OCR agent: PDF -> page images + positioned text lines.

* Digital pages use the PDF's own text layer (exact, instant).
* Scanned pages go through the configured OCR engine, in parallel within the process-wide
  OCR budget, with an on-disk cache keyed by (file hash, page, dpi, engine version, options).
"""

from __future__ import annotations

import hashlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from agentic_extractor.agents.base import Agent
from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import BBox, Page, TextLine, TextSource
from agentic_extractor.core.state import DocumentState
from agentic_extractor.files import read_json_cache, write_json_atomic
from agentic_extractor.ocr_engines import LazyOcrEngine, OcrEngine, cache_key
from agentic_extractor.ocr_engines.budget import OCR_BUDGET
from agentic_extractor.reading.pdf import PdfDocument
from agentic_extractor.tracing import in_current_context


def text_layer_lines(doc: PdfDocument, number: int) -> list[TextLine]:
    width, height = doc.page_size(number)
    lines: list[TextLine] = []
    for block in doc.text_dict(number)["blocks"]:
        for line in block.get("lines", []):
            text = "".join(span["text"] for span in line["spans"]).strip()
            if not text:
                continue
            x0, y0, x1, y1 = line["bbox"]
            bbox = BBox(x0 / width, y0 / height, x1 / width, y1 / height)
            lines.append(TextLine(text, bbox, 1.0, number, TextSource.TEXT_LAYER))
    return lines


def usable_text_layer(doc: PdfDocument, number: int, config: OcrConfig) -> list[TextLine]:
    """Page ``number``'s text-layer lines when the page counts as digital (at least
    ``ocr.min_text_layer_chars`` of text, and ``ocr.use_text_layer`` on); else none, and the
    page is OCR'd. The one rule for "has a text layer", wherever it is asked."""
    if not config.use_text_layer:
        return []
    lines = text_layer_lines(doc, number)
    return lines if sum(len(ln.text) for ln in lines) >= config.min_text_layer_chars else []


class OcrAgent(Agent):
    name = "ocr"
    role = "Page images and positioned text: the PDF's text layer, else OCR"

    def __init__(self, config: OcrConfig, engine: OcrEngine | None = None) -> None:
        super().__init__()
        self.config = config
        self.engine = engine or LazyOcrEngine(config)  # the pipeline passes its shared engine

    def run(self, state: DocumentState) -> None:
        data = state.source.read_bytes()
        file_hash = hashlib.sha256(data).hexdigest()
        state.document_id = file_hash
        pages: list[Page] = []
        needs_ocr: list[Page] = []
        with PdfDocument(data) as doc:
            for index in range(1, doc.page_count + 1):
                state.check_stop()  # a cancelled run stops between pages, not after them all
                page = Page(number=index, image=doc.render(index, self.config.dpi))
                if lines := usable_text_layer(doc, index, self.config):
                    page.lines, page.has_text_layer = lines, True
                if not page.has_text_layer:
                    needs_ocr.append(page)
                pages.append(page)

        if needs_ocr:
            workers = min(self.config.workers, len(needs_ocr))
            with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="ocr") as pool:
                read = in_current_context(lambda p: self._ocr_page(p, file_hash, state))
                results = pool.map(read, needs_ocr)
                for page, lines in zip(needs_ocr, results, strict=True):
                    page.lines = lines

        for page in pages:
            page.lines.sort(key=lambda ln: (round(ln.bbox.cy, 3), ln.bbox.x0))
        state.pages = pages

        n_lines = sum(len(p.lines) for p in pages)
        ocr_conf = [ln.confidence for p in needs_ocr for ln in p.lines]
        mean_conf = float(np.mean(ocr_conf)) if ocr_conf else 1.0
        self.tell(
            state,
            "pages_ready",
            f"{len(pages)} pages ({len(pages) - len(needs_ocr)} text-layer, {len(needs_ocr)} "
            f"OCR via {self.config.engine}); {n_lines} lines, mean OCR confidence {mean_conf:.2f}",
            {"pages": len(pages), "ocr_pages": [p.number for p in needs_ocr], "lines": n_lines},
        )

    # ------------------------------------------------------------------ OCR + cache
    def _cache_path(self, file_hash: str, page: int) -> Path | None:
        if not self.config.cache_dir:
            return None
        digest = cache_key(self.engine, file_hash, page, self.config.dpi)
        return Path(self.config.cache_dir) / f"{digest}.json"

    def _ocr_page(self, page: Page, file_hash: str, state: DocumentState) -> list[TextLine]:
        cache = self._cache_path(file_hash, page.number)
        raw = read_json_cache(cache)
        if raw is None:
            state.check_stop()  # before the slow part: a page's OCR takes seconds
            h, w = page.image.shape[:2]
            with OCR_BUDGET.slot(self.config.workers):
                found = self.engine.recognize(page.image)
            raw = [
                {
                    "text": r.text,
                    "bbox": [r.x0 / w, r.y0 / h, r.x1 / w, r.y1 / h],
                    "conf": r.confidence,
                }
                for r in found
            ]
            if cache:
                write_json_atomic(cache, raw)
        return [
            TextLine(r["text"], BBox(*r["bbox"]), float(r["conf"]), page.number, TextSource.OCR)
            for r in raw
        ]
