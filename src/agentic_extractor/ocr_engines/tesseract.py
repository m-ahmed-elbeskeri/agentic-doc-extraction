"""Tesseract engine (optional extra ``[tesseract]`` + the ``tesseract`` binary on PATH).

Good on printed text, weaker than RapidOCR on handwriting - provided so the OCR stage
can be swapped by config (``ocr.engine: tesseract``).
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import RGBImage
from agentic_extractor.ocr_engines.base import OcrEngine, RawLine


class TesseractEngine(OcrEngine):
    name = "tesseract"

    def __init__(self, config: OcrConfig) -> None:
        try:
            import pytesseract
        except ImportError as exc:  # pragma: no cover - depends on optional extra
            raise RuntimeError(
                "ocr.engine=tesseract needs `pip install agentic-extractor[tesseract]`"
            ) from exc
        self._tess: Any = pytesseract
        self._lang = config.tesseract_lang

    @property
    def version(self) -> str:
        return f"tesseract=={self._tess.get_tesseract_version()}"

    def cache_identity(self) -> tuple[object, ...]:
        return (*super().cache_identity(), self._lang)

    def recognize(self, image: RGBImage) -> list[RawLine]:
        data = self._tess.image_to_data(
            image, lang=self._lang, output_type=self._tess.Output.DICT, config="--psm 11"
        )
        groups: dict[tuple[int, int, int], list[int]] = defaultdict(list)
        for i, word in enumerate(data["text"]):
            if str(word).strip() and float(data["conf"][i]) >= 0:
                key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
                groups[key].append(i)
        lines = []
        for idx in groups.values():
            words = [str(data["text"][i]).strip() for i in idx]
            x0 = min(data["left"][i] for i in idx)
            y0 = min(data["top"][i] for i in idx)
            x1 = max(data["left"][i] + data["width"][i] for i in idx)
            y1 = max(data["top"][i] + data["height"][i] for i in idx)
            conf = sum(float(data["conf"][i]) for i in idx) / len(idx) / 100.0
            lines.append(RawLine(" ".join(words), x0, y0, x1, y1, conf))
        return lines
