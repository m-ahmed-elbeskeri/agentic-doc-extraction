"""Provider-neutral VLM request/response types."""

from __future__ import annotations

import base64
import hashlib
import json
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


class VlmError(RuntimeError):
    """The VLM call failed or returned unusable output."""


class VlmRefusal(VlmError):
    """The model declined the request (e.g. a safety classifier fired)."""


@dataclass(frozen=True, slots=True)
class VlmImage:
    png: bytes
    label: str

    @property
    def b64(self) -> str:
        return base64.standard_b64encode(self.png).decode("ascii")

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.png).hexdigest()


@dataclass(frozen=True, slots=True)
class VlmRequest:
    system: str
    prompt: str
    images: tuple[VlmImage, ...]
    schema: dict[str, Any]
    schema_name: str = "extraction"

    def fingerprint(self, *extra: Any) -> str:
        """Stable hash of everything that affects the answer (used as a cache key)."""
        payload = json.dumps(
            {
                "system": self.system,
                "prompt": self.prompt,
                "images": [(img.label, img.sha256) for img in self.images],
                "schema": self.schema,
                "extra": extra,
            },
            sort_keys=True,
        )
        return hashlib.sha256(payload.encode()).hexdigest()


@dataclass(slots=True)
class VlmResponse:
    data: dict[str, Any]
    model: str
    usage: dict[str, int] = field(default_factory=dict)
    cached: bool = False


class VlmClient(ABC):
    provider: str = "base"
    model: str = ""

    @abstractmethod
    def complete_json(self, request: VlmRequest) -> VlmResponse:
        """Send images + prompt, return JSON conforming to ``request.schema``."""

    def cache_identity(self) -> tuple[Any, ...]:
        return (self.provider, self.model)


_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)


def parse_json_object(text: str) -> dict[str, Any]:
    """Parse a JSON object, tolerating markdown fences or prose around it."""
    cleaned = _FENCE.sub("", text.strip())
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start < 0 or end <= start:
            raise VlmError(f"model did not return JSON: {text[:200]!r}") from None
        try:
            data = json.loads(cleaned[start : end + 1])
        except json.JSONDecodeError as exc:
            raise VlmError(f"model returned malformed JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise VlmError("model returned JSON that is not an object")
    return data
