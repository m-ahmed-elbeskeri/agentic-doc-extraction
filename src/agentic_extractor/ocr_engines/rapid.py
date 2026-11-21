"""RapidOCR (PaddleOCR models on ONNX Runtime): pip-installable, CPU-only, deterministic."""

from __future__ import annotations

import os
import threading
from importlib.metadata import version as pkg_version
from typing import Any

from agentic_extractor.config import OcrConfig
from agentic_extractor.ocr_engines.base import OcrEngine, RawLine
from agentic_extractor.types import RGBImage


class RapidOcrEngine(OcrEngine):
    name = "rapidocr"

    def __init__(self, config: OcrConfig) -> None:
        self._config = config
        self._local = threading.local()  # one ONNX session set per worker thread

    @property
    def version(self) -> str:
        return f"rapidocr-onnxruntime=={pkg_version('rapidocr-onnxruntime')}"

    def _engine(self) -> Any:
        engine = getattr(self._local, "engine", None)
        if engine is None:
            from rapidocr_onnxruntime import RapidOCR

            # Pass-through of RapidOCR config keys (global keys as-is, detector keys
            # prefixed `det_`, recogniser keys `rec_`), e.g. {"text_score": 0.3}.
            options = {**self._threads(), **self._config.rapidocr_options}
            engine = RapidOCR(**options)
            self._local.engine = engine
        return engine

    def _threads(self) -> dict[str, int]:
        """Bounded ONNX threads: by default every session uses all cores, so a few workers
        oversubscribe the CPU. Measured on 8 cores: 4 workers x all threads took 155 s for the
        8-page scan; 2 workers x 4 threads took 91 s with half the CPU."""
        per = self._config.threads_per_worker or max(1, physical_cores() // self._config.workers)
        return {"intra_op_num_threads": per, "inter_op_num_threads": 1}

    def recognize(self, image: RGBImage) -> list[RawLine]:
        result, _elapsed = self._engine()(image)
        lines: list[RawLine] = []
        for box, text, score in result or []:
            xs = [float(p[0]) for p in box]
            ys = [float(p[1]) for p in box]
            clean = str(text).strip()
            if clean:
                lines.append(RawLine(clean, min(xs), min(ys), max(xs), max(ys), float(score)))
        return lines


def physical_cores() -> int:
    try:
        import psutil  # type: ignore[import-untyped,unused-ignore]

        return int(psutil.cpu_count(logical=False) or os.cpu_count() or 1)
    except ImportError:  # psutil is optional: assume two logical CPUs per core
        return max(1, (os.cpu_count() or 2) // 2)
