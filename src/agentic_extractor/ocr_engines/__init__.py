"""Pluggable OCR engines. Add one by implementing :class:`OcrEngine` and registering it.

:func:`shared_engine` is what the pipeline uses: one engine per engine configuration for the
whole process, so model sessions are loaded once and reused by every agent and every request.
"""

from __future__ import annotations

import threading
from collections.abc import Callable

from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import RGBImage
from agentic_extractor.ocr_engines.base import OcrEngine, RawLine, cache_key
from agentic_extractor.plugins import load_plugins

EngineFactory = Callable[[OcrConfig], OcrEngine]


def _rapidocr(config: OcrConfig) -> OcrEngine:
    # Imported when used, so an engine's dependencies are needed only by those who choose it.
    from agentic_extractor.ocr_engines.rapid import RapidOcrEngine

    return RapidOcrEngine(config)


def _tesseract(config: OcrConfig) -> OcrEngine:
    from agentic_extractor.ocr_engines.tesseract import TesseractEngine

    return TesseractEngine(config)


# `ocr.engine` names one of these. The built-ins are registered like any other engine: one may
# be replaced only on purpose, with register(name, replace=True).
_REGISTRY: dict[str, EngineFactory] = {"rapidocr": _rapidocr, "tesseract": _tesseract}


def register(name: str, *, replace: bool = False) -> Callable[[EngineFactory], EngineFactory]:
    """Decorator: ``@register("myocr")`` on a factory makes ``ocr.engine: myocr`` use it. A name
    already taken is an error unless ``replace`` is set, as for ``register_form``."""

    def deco(factory: EngineFactory) -> EngineFactory:
        if name in _REGISTRY and not replace:
            raise ValueError(
                f"an OCR engine named {name!r} is already registered: give yours its own name, "
                "or pass replace=True"
            )
        _REGISTRY[name] = factory
        return factory

    return deco


def engines() -> list[str]:
    """Every registered engine name (plug-ins loaded first), for config validation."""
    load_plugins()
    return sorted(_REGISTRY)


def create_engine(config: OcrConfig) -> OcrEngine:
    load_plugins()
    factory = _REGISTRY.get(config.engine)
    if factory is None:
        raise ValueError(f"unknown OCR engine {config.engine!r}; registered: {sorted(_REGISTRY)}")
    return factory(config)


# The OcrConfig fields an engine is built from; the others (dpi, caches, ...) are the pipeline's.
_ENGINE_FIELDS = {
    "engine", "workers", "threads_per_worker", "tesseract_lang", "rapidocr_options", "options"
}  # fmt: skip
_SHARED: dict[str, OcrEngine] = {}
_SHARED_LOCK = threading.Lock()


class LazyOcrEngine(OcrEngine):
    """Builds the configured engine on first use, so a run that needs no OCR (a digital PDF)
    never loads an engine or its optional dependencies."""

    def __init__(self, config: OcrConfig) -> None:
        self.name = config.engine
        self._config = config
        self._engine: OcrEngine | None = None
        self._lock = threading.Lock()

    def _inner(self) -> OcrEngine:
        with self._lock:
            if self._engine is None:
                self._engine = create_engine(self._config)
            return self._engine

    @property
    def version(self) -> str:
        return self._inner().version

    def cache_identity(self) -> tuple[object, ...]:
        return self._inner().cache_identity()

    def recognize(self, image: RGBImage) -> list[RawLine]:
        return self._inner().recognize(image)


def shared_engine(config: OcrConfig) -> OcrEngine:
    """The process's engine for this configuration (created lazily, then reused)."""
    key = config.model_dump_json(include=_ENGINE_FIELDS)
    with _SHARED_LOCK:
        if key not in _SHARED:
            _SHARED[key] = LazyOcrEngine(config.model_copy(deep=True))
        return _SHARED[key]


__all__ = [
    "LazyOcrEngine",
    "OcrEngine",
    "RawLine",
    "cache_key",
    "create_engine",
    "engines",
    "register",
    "shared_engine",
]
