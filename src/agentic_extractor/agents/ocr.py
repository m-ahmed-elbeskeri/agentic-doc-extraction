"""OCR agent: PDF -> page images + positioned text lines.

* Digital pages use the PDF's own text layer (exact, instant).
* Scanned pages go through the configured OCR engine, in parallel, with an on-disk cache
  keyed by (file hash, page, dpi, engine version, engine options).
"""

from __future__ import annotations

import hashlib
import json
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf

from agentic_extractor.agents.base import Agent
from agentic_extractor.config import OcrConfig
from agentic_extractor.ocr_engines import OcrEngine, create_engine
from agentic_extractor.state import DocumentState
from agentic_extractor.types import BBox, Page, RGBImage, TextLine, TextSource

# One OCR budget per process: at most `ocr.workers` pages are recognised at once across every
# document in flight, so concurrent requests queue for a slot instead of thrashing the CPU.
_SLOTS: dict[int, threading.BoundedSemaphore] = {}
_SLOTS_LOCK = threading.Lock()


def ocr_slots(workers: int) -> threading.BoundedSemaphore:
    with _SLOTS_LOCK:
        if workers not in _SLOTS:
            _SLOTS[workers] = threading.BoundedSemaphore(workers)
        return _SLOTS[workers]


def render_page(page: Any, dpi: int) -> RGBImage:
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB, alpha=False)
    image: RGBImage = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
    return image.copy()  # own the memory; the pixmap buffer is freed with `pix`


def text_layer_lines(page: Any, number: int) -> list[TextLine]:
    width, height = page.rect.width, page.rect.height
    lines: list[TextLine] = []
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            text = "".join(span["text"] for span in line["spans"]).strip()
            if not text:
                continue
            x0, y0, x1, y1 = line["bbox"]
            bbox = BBox(x0 / width, y0 / height, x1 / width, y1 / height)
            lines.append(TextLine(text, bbox, 1.0, number, TextSource.TEXT_LAYER))
    return lines


class OcrAgent(Agent):
    name = "ocr"

    def __init__(self, config: OcrConfig, engine: OcrEngine | None = None) -> None:
        super().__init__()
        self.config = config
        self._engine = engine

    @property
    def engine(self) -> OcrEngine:
        if self._engine is None:
            self._engine = create_engine(self.config)
        return self._engine

    def run(self, state: DocumentState) -> None:
        data = state.source.read_bytes()
        file_hash = hashlib.sha256(data).hexdigest()
        doc: Any = pymupdf.open(stream=data, filetype="pdf")
        pages: list[Page] = []
        needs_ocr: list[Page] = []
        for index, pdf_page in enumerate(doc, start=1):
            page = Page(number=index, image=render_page(pdf_page, self.config.dpi))
            if self.config.use_text_layer:
                lines = text_layer_lines(pdf_page, index)
                if sum(len(ln.text) for ln in lines) >= self.config.min_text_layer_chars:
                    page.lines, page.has_text_layer = lines, True
            if not page.has_text_layer:
                needs_ocr.append(page)
            pages.append(page)
        doc.close()

        if needs_ocr:
            workers = min(self.config.workers, len(needs_ocr))
            with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="ocr") as pool:
                results = pool.map(lambda p: self._ocr_page(p, file_hash), needs_ocr)
                for page, lines in zip(needs_ocr, results, strict=True):
                    page.lines = lines

        for page in pages:
            page.lines.sort(key=lambda ln: (round(ln.bbox.cy, 3), ln.bbox.x0))
        state.pages = pages

        n_lines = sum(len(p.lines) for p in pages)
        ocr_conf = [ln.confidence for p in needs_ocr for ln in p.lines]
        mean_conf = float(np.mean(ocr_conf)) if ocr_conf else 1.0
        state.send(
            self.name,
            "layout",
            "pages_ready",
            f"{len(pages)} pages ({len(pages) - len(needs_ocr)} text-layer, {len(needs_ocr)} "
            f"OCR via {self.config.engine}); {n_lines} lines, mean OCR confidence {mean_conf:.2f}",
            {"pages": len(pages), "ocr_pages": [p.number for p in needs_ocr], "lines": n_lines},
        )

    # ------------------------------------------------------------------ OCR + cache
    def _cache_path(self, file_hash: str, page: int) -> Path | None:
        if not self.config.cache_dir:
            return None
        key = json.dumps(
            [
                file_hash,
                page,
                self.config.dpi,
                self.engine.version,
                self.config.rapidocr_options,
                self.config.engine,
            ],
            sort_keys=True,
        )
        digest = hashlib.sha256(key.encode()).hexdigest()[:24]
        return Path(self.config.cache_dir) / f"{digest}.json"

    def _ocr_page(self, page: Page, file_hash: str) -> list[TextLine]:
        cache = self._cache_path(file_hash, page.number)
        if cache and cache.exists():
            raw = json.loads(cache.read_text(encoding="utf-8"))
        else:
            h, w = page.image.shape[:2]
            with ocr_slots(self.config.workers):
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
                cache.parent.mkdir(parents=True, exist_ok=True)
                cache.write_text(json.dumps(raw), encoding="utf-8")
        return [
            TextLine(r["text"], BBox(*r["bbox"]), float(r["conf"]), page.number, TextSource.OCR)
            for r in raw
        ]
