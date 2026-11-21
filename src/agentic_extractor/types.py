"""Core value objects shared by every agent.

Coordinates are always *normalised* to the page (0..1 on both axes, origin top-left) so
rules written against one rendering DPI work at any other.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

import numpy as np
import numpy.typing as npt

RGBImage = npt.NDArray[np.uint8]


@dataclass(frozen=True, slots=True)
class BBox:
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2

    @property
    def width(self) -> float:
        return self.x1 - self.x0

    @property
    def height(self) -> float:
        return self.y1 - self.y0

    def contains_center_of(self, other: BBox) -> bool:
        return self.x0 <= other.cx <= self.x1 and self.y0 <= other.cy <= self.y1

    def to_pixels(self, width: int, height: int) -> tuple[int, int, int, int]:
        """Clamp and convert to integer pixel coordinates (x0, y0, x1, y1)."""
        x0 = max(0, min(width, round(self.x0 * width)))
        x1 = max(0, min(width, round(self.x1 * width)))
        y0 = max(0, min(height, round(self.y0 * height)))
        y1 = max(0, min(height, round(self.y1 * height)))
        return x0, y0, x1, y1

    def as_list(self) -> list[float]:
        return [round(self.x0, 4), round(self.y0, 4), round(self.x1, 4), round(self.y1, 4)]


class TextSource(StrEnum):
    TEXT_LAYER = "text_layer"
    OCR = "ocr"


@dataclass(frozen=True, slots=True)
class TextLine:
    """One line of text with its page position and recognition confidence."""

    text: str
    bbox: BBox
    confidence: float
    page: int
    source: TextSource

    @property
    def squashed(self) -> str:
        """Lower-case alphanumerics only - robust to OCR spacing/punctuation noise."""
        return squash(self.text)


def squash(text: str) -> str:
    return "".join(ch for ch in text.lower() if ch.isalnum())


@dataclass(slots=True)
class Page:
    number: int  # 1-based
    image: RGBImage
    lines: list[TextLine] = field(default_factory=list)
    has_text_layer: bool = False
    section_spans: list[tuple[str, float, float]] = field(default_factory=list)

    @property
    def height_px(self) -> int:
        return int(self.image.shape[0])

    @property
    def width_px(self) -> int:
        return int(self.image.shape[1])


class Severity(StrEnum):
    ERROR = "error"
    WARNING = "warning"
    INFO = "info"


@dataclass(frozen=True, slots=True)
class Issue:
    severity: Severity
    code: str
    message: str
    path: str | None = None
    agent: str = ""
    reviewable: bool = False  # True -> a VLM reviewer may be able to resolve it

    def to_dict(self) -> dict[str, Any]:
        return {
            "severity": self.severity.value,
            "code": self.code,
            "message": self.message,
            "path": self.path,
            "agent": self.agent,
        }


@dataclass(slots=True)
class FieldCandidate:
    """A proposed value for one output path, with provenance."""

    path: str
    value: Any
    confidence: float
    source: str  # which agent/strategy proposed it
    raw: str | None = None
    page: int | None = None
    bbox: BBox | None = None
    notes: list[str] = field(default_factory=list)
    kind: str = "text"  # normaliser type (name, date, ni, ...)
    repairs: int = 0  # OCR repairs and reconciliations applied (notes also hold evidence)

    def to_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "value": self.value,
            "raw": self.raw,
            "confidence": round(self.confidence, 3),
            "source": self.source,
            "page": self.page,
            "bbox": self.bbox.as_list() if self.bbox else None,
            "kind": self.kind,
            "notes": self.notes,
            "repairs": self.repairs,
        }


@dataclass(frozen=True, slots=True)
class AgentMessage:
    """Inter-agent message, recorded on the blackboard for full traceability."""

    sender: str
    recipient: str
    kind: str
    summary: str
    payload: dict[str, Any] = field(default_factory=dict)
    ts: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "sender": self.sender,
            "recipient": self.recipient,
            "kind": self.kind,
            "summary": self.summary,
            "payload": self.payload,
        }
