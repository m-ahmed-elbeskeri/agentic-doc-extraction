"""RapidOCR (PaddleOCR models on ONNX Runtime): pip-installable, CPU-only, deterministic."""

from __future__ import annotations

import os
import queue
from importlib.metadata import version as pkg_version
from typing import Any

from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import RGBImage
from agentic_extractor.ocr_engines.base import OcrEngine, RawLine


class RapidOcrEngine(OcrEngine):
    name = "rapidocr"

    def __init__(self, config: OcrConfig) -> None:
        self._config = config
        # Idle ONNX session sets. A RapidOCR instance is used by one thread at a time, so a call
        # takes one (or builds one when all are busy) and puts it back. They outlive the worker
        # threads of any one run, so later documents reuse them instead of reloading the models.
        self._idle: queue.SimpleQueue[Any] = queue.SimpleQueue()

    @property
    def version(self) -> str:
        return f"rapidocr-onnxruntime=={pkg_version('rapidocr-onnxruntime')}"

    def cache_identity(self) -> tuple[object, ...]:
        return (*super().cache_identity(), self._config.rapidocr_options)

    def _new_session(self) -> Any:
        from rapidocr_onnxruntime import RapidOCR

        # Pass-through of RapidOCR config keys (global keys as-is, detector keys
        # prefixed `det_`, recogniser keys `rec_`), e.g. {"text_score": 0.3}.
        options = {**self._threads(), **self._config.rapidocr_options}
        return RapidOCR(**options)

    def _threads(self) -> dict[str, int]:
        """Bounded ONNX threads: by default every session uses all cores, so a few workers
        oversubscribe the CPU. Measured on 8 cores: 4 workers x all threads took 155 s for the
        8-page scan; 2 workers x 4 threads took 91 s with half the CPU."""
        per = self._config.threads_per_worker or max(1, physical_cores() // self._config.workers)
        return {"intra_op_num_threads": per, "inter_op_num_threads": 1}

    def recognize(self, image: RGBImage) -> list[RawLine]:
        try:
            session = self._idle.get_nowait()
        except queue.Empty:
            session = self._new_session()
        try:
            result, _elapsed = session(image)
        finally:
            self._idle.put(session)
        lines: list[RawLine] = []
        for box, text, score in result or []:
            xs = [float(p[0]) for p in box]
            ys = [float(p[1]) for p in box]
            clean = str(text).strip()
            if clean:
                lines.append(RawLine(clean, min(xs), min(ys), max(xs), max(ys), float(score)))
        return lines


def physical_cores() -> int:
    """The machine's physical cores, which ONNX Runtime threads are sized by. psutil (installed
    with PyMuPDF) counts them; without it, the logical CPUs halved, as most x86 machines run two
    threads a core: on one that does not, ``ocr.threads_per_worker`` sets the count outright."""
    try:
        import psutil  # type: ignore[import-untyped,unused-ignore]

        return int(psutil.cpu_count(logical=False) or os.cpu_count() or 1)
    except ImportError:
        return max(1, (os.cpu_count() or 2) // 2)
