from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass

from agentic_extractor.types import RGBImage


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

    @abstractmethod
    def recognize(self, image: RGBImage) -> list[RawLine]:
        """Return text lines found in an RGB uint8 image."""
