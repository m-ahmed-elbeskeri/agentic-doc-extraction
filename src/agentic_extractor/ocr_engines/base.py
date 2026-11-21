from __future__ import annotations

import hashlib
import json
from abc import ABC, abstractmethod
from dataclasses import dataclass

from agentic_extractor.core.records import RGBImage


@dataclass(frozen=True, slots=True)
class RawLine:
    """An engine's output line, in *pixel* coordinates of the image it was given."""

    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    confidence: float


class OcrEngine(ABC):
    name: str = "base"

    @property
    def version(self) -> str:
        """Bumping this invalidates cached OCR output."""
        return "1"

    def cache_identity(self) -> tuple[object, ...]:
        """Everything about this engine that changes what it reads (part of the OCR cache key).
        An engine with settings that change its output adds them."""
        return (self.name, self.version)

    @abstractmethod
    def recognize(self, image: RGBImage) -> list[RawLine]:
        """Return text lines found in an RGB uint8 image."""


def cache_key(engine: OcrEngine, *where: object) -> str:
    """The cache key of one OCR result: where it was read (file, page, resolution, region)
    plus the engine's identity, so changing any engine setting reads again."""
    key = json.dumps([*where, *engine.cache_identity()], sort_keys=True, default=str)
    return hashlib.sha256(key.encode()).hexdigest()[:24]
