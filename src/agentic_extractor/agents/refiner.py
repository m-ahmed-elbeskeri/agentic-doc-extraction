"""OCR refinement agent: a second, higher-resolution read of every answer box.

Page-level OCR is tuned for layout (finding labels); handwriting inside a small box is
often read better when the box is cropped and re-recognised at higher DPI. Neither pass
is reliably better, so this agent keeps both readings and arbitrates per field:

1. a reading whose *normalised* value is format-valid beats one that is not;
2. then the reading with more words confirmed by the form's own printed vocabulary or by
   names found elsewhere on the form (e.g. "trustee" in a username);
3. then the higher OCR confidence.
"""

from __future__ import annotations

import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pymupdf

from agentic_extractor.agents.base import Agent
from agentic_extractor.agents.ocr import ocr_slots, render_page
from agentic_extractor.config import OcrConfig
from agentic_extractor.normalize import normalize
from agentic_extractor.ocr_engines import OcrEngine, create_engine
from agentic_extractor.state import DocumentState
from agentic_extractor.types import BBox, RGBImage, Severity, squash

TEXT_KINDS = {"text", "text_right", "digits"}
_WORD = re.compile(r"[a-z]{4,}")


class OcrRefinementAgent(Agent):
    name = "ocr_refiner"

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
        scanned = {p.number for p in state.pages if not p.has_text_layer}
        specs = {
            path: spec
            for spec in state.template.fields
            if spec.kind in TEXT_KINDS
            for path in spec.path
            if (cand := state.candidates.get(path)) is not None and cand.page in scanned
        }
        if not specs:
            return
        vocabulary = self._vocabulary(state)
        file_hash = hashlib.sha256(state.source.read_bytes()).hexdigest()
        doc = pymupdf.open(state.source)
        pages: dict[int, RGBImage] = {}
        vocab_labels = state.template.label_vocabulary()
        cfg = state.settings.normalization
        changed = 0
        try:
            for path, spec in specs.items():
                current = state.candidates.get(path)
                if current is None or current.source != "rules_extractor" or not current.bbox:
                    continue  # never invent values for blank boxes
                box = current.bbox
                pad_x, pad_y = 0.006, 0.25 * box.height
                region = BBox(
                    max(0.0, box.x0 - pad_x),
                    max(0.0, box.y0 - pad_y),
                    min(1.0, box.x1 + pad_x),
                    min(1.0, box.y1 + pad_y),
                )
                lines = self._read_region(doc, pages, current.page or 1, region, file_hash)
                lines = [
                    ln
                    for ln in lines
                    if not (len(ln["text"].strip()) <= 2 and float(ln["conf"]) < 0.6)
                    and not any(m.matches(squash(ln["text"])) for m in vocab_labels)
                ]
                if not lines:
                    continue
                joiner = "" if spec.kind == "digits" else " "
                text = joiner.join(ln["text"] for ln in lines)
                conf = min(float(ln["conf"]) for ln in lines)
                if str(current.value) == text:
                    continue
                old = self._score(
                    spec.normalize, str(current.value), current.confidence, vocabulary, cfg
                )
                new = self._score(spec.normalize, text, conf, vocabulary, cfg)
                if new > old:
                    current.notes.append(
                        f"{self.config.reread_dpi}-dpi re-read preferred {text!r} over "
                        f"{current.value!r} (validity/vocabulary/confidence {new} vs {old})"
                    )
                    current.raw, current.value, current.confidence = text, text, conf
                    current.source = self.name
                    changed += 1
        finally:
            doc.close()
        state.send(
            self.name,
            "normalizer",
            "regions_reread",
            f"re-read {len(specs)} answers at {self.config.reread_dpi} dpi: "
            f"{changed} reading(s) replaced by the better-scoring second read",
            {"changed": changed},
        )

    # ------------------------------------------------------------------ scoring
    @staticmethod
    def _vocabulary(state: DocumentState) -> set[str]:
        words: set[str] = set()
        for ln in state.all_lines():
            if len(ln.text) > 25 and ln.confidence >= 0.9:  # printed sentences
                words.update(_WORD.findall(ln.text.lower()))
        for cand in state.candidates.values():
            if cand.kind == "name" and isinstance(cand.value, str):
                words.update(re.findall(r"[a-z]{3,}", cand.value.lower()))
        return words

    @staticmethod
    def _score(
        kind: str, text: str, conf: float, vocabulary: set[str], cfg: Any
    ) -> tuple[int, int, float]:
        result = normalize(kind, text, cfg)
        tokens = re.findall(r"[a-z]{3,}", text.lower())
        hits = sum(1 for t in tokens if t in vocabulary)
        return (int(result.ok), hits, conf)

    # ------------------------------------------------------------------ OCR with cache
    def _read_region(
        self,
        doc: Any,
        pages: dict[int, RGBImage],
        page_no: int,
        region: BBox,
        file_hash: str,
    ) -> list[dict[str, Any]]:
        cache_file = self._cache_file(file_hash, page_no, region)
        if cache_file and cache_file.exists():
            cached: list[dict[str, Any]] = json.loads(cache_file.read_text(encoding="utf-8"))
            return cached
        if page_no not in pages:
            pages[page_no] = render_page(doc[page_no - 1], self.config.reread_dpi)
        image = pages[page_no]
        x0, y0, x1, y1 = region.to_pixels(image.shape[1], image.shape[0])
        crop = image[y0:y1, x0:x1].copy()
        lines: list[dict[str, Any]] = []
        if crop.size:
            raw = sorted(self.engine.recognize(crop), key=lambda r: (round(r.y0 / 20), r.x0))
            lines = [{"text": r.text, "conf": r.confidence} for r in raw]
        if cache_file:
            cache_file.parent.mkdir(parents=True, exist_ok=True)
            cache_file.write_text(json.dumps(lines), encoding="utf-8")
        return lines

    def _cache_file(self, file_hash: str, page: int, region: BBox) -> Path | None:
        if not self.config.cache_dir:
            return None
        key = json.dumps(
            [
                file_hash,
                page,
                region.as_list(),
                self.config.reread_dpi,
                self.engine.version,
                self.config.rapidocr_options,
            ],
            sort_keys=True,
        )
        return (
            Path(self.config.cache_dir)
            / "regions"
            / f"{hashlib.sha256(key.encode()).hexdigest()[:24]}.json"
        )


class OcrCrossCheckAgent(OcrRefinementAgent):
    """A second reader that never changes a value, only doubts it.

    Each handwritten answer is cropped and recognised again, at a different resolution from the
    page-level pass, then normalised the same way. Where the two readings disagree the field is
    queued for review (`OCR_DISAGREES`). Two independent misreads rarely agree, so on the golden
    set this flags every wrong field, including ones the first read was confident about (a
    username read as `Janedoetrusfee` at 0.96); it also flags some right ones, which the reviewer
    then confirms.
    """

    name = "ocr_cross_check"

    def run(self, state: DocumentState) -> None:
        scanned = {p.number for p in state.pages if not p.has_text_layer}
        labels = state.template.label_vocabulary()
        cfg = state.settings.normalization
        file_hash = hashlib.sha256(state.source.read_bytes()).hexdigest()
        jobs: list[tuple[str, str, Any, int, BBox]] = []
        for spec in state.template.fields:
            if spec.kind not in TEXT_KINDS:
                continue
            for path in spec.path:
                cand = state.candidates.get(path)
                if cand is None or cand.value is None or not cand.bbox:
                    continue
                if cand.page not in scanned or path in state.reviewed:
                    continue
                box = cand.bbox
                region = BBox(
                    max(0.0, box.x0 - 0.006),
                    max(0.0, box.y0 - 0.25 * box.height),
                    min(1.0, box.x1 + 0.006),
                    min(1.0, box.y1 + 0.25 * box.height),
                )
                jobs.append((path, spec.normalize, cand.value, cand.page or 1, region))
        with pymupdf.open(state.source) as doc:
            # Render the pages that are not cached first; the crops are then read in parallel
            # within the process-wide OCR budget (ocr.workers), like the page-level pass.
            pages: dict[int, RGBImage] = {}
            for _, _, _, page_no, region in jobs:
                cached = self._cache_file(file_hash, page_no, region)
                if page_no not in pages and not (cached and cached.exists()):
                    pages[page_no] = render_page(doc[page_no - 1], self.config.reread_dpi)
            slots = ocr_slots(self.config.workers)

            def read(job: tuple[str, str, Any, int, BBox]) -> list[dict[str, Any]]:
                with slots:
                    return self._read_region(doc, pages, job[3], job[4], file_hash)

            with ThreadPoolExecutor(max_workers=max(1, self.config.workers)) as pool:
                readings = list(pool.map(read, jobs))
        disagree = 0
        for (path, kind, value, _, _), read_lines in zip(jobs, readings, strict=True):
            answer = [
                ln for ln in read_lines if not any(m.matches(squash(ln["text"])) for m in labels)
            ]
            second = " ".join(ln["text"] for ln in answer)
            again = normalize(kind, second, cfg)
            canon = again.value if again.ok and again.value is not None else second
            if squash(str(canon)) == squash(str(value)):
                continue
            disagree += 1
            self.issue(
                state,
                Severity.WARNING,
                "OCR_DISAGREES",
                f"a second read of the answer gives {second!r}",
                path,
                reviewable=True,
            )
        checked = len(jobs)
        state.send(
            self.name,
            "validation",
            "cross_checked",
            f"re-read {checked} handwritten answer(s); {disagree} disagree with the first read",
            {"checked": checked, "disagree": disagree},
        )
