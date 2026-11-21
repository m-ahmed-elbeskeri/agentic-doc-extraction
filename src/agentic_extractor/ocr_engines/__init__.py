"""Pluggable OCR engines. Add one by implementing :class:`OcrEngine` and registering it."""

from __future__ import annotations

from collections.abc import Callable

from agentic_extractor.config import OcrConfig
from agentic_extractor.ocr_engines.base import OcrEngine, RawLine

_REGISTRY: dict[str, Callable[[OcrConfig], OcrEngine]] = {}


def register(
    name: str,
) -> Callable[[Callable[[OcrConfig], OcrEngine]], Callable[[OcrConfig], OcrEngine]]:
    def deco(factory: Callable[[OcrConfig], OcrEngine]) -> Callable[[OcrConfig], OcrEngine]:
        _REGISTRY[name] = factory
        return factory

    return deco


def create_engine(config: OcrConfig) -> OcrEngine:
    # Imported lazily so optional engines don't need their dependencies installed.
    if config.engine == "rapidocr":
        from agentic_extractor.ocr_engines.rapid import RapidOcrEngine

        return RapidOcrEngine(config)
    if config.engine == "tesseract":
        from agentic_extractor.ocr_engines.tesseract import TesseractEngine

        return TesseractEngine(config)
    if config.engine in _REGISTRY:
        return _REGISTRY[config.engine](config)
    raise ValueError(f"unknown OCR engine {config.engine!r}")


__all__ = ["OcrEngine", "RawLine", "create_engine", "register"]
