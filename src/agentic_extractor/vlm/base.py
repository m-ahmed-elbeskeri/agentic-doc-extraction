"""Provider-neutral VLM request/response types."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any

from agentic_extractor.config import VlmConfig


class VlmError(RuntimeError):
    """The VLM call failed or returned unusable output."""


class VlmRefusal(VlmError):
    """The model declined the request (e.g. a safety classifier fired)."""


class VlmConfigError(ValueError):
    """The provider refuses every request: bad credentials, no access to the model, an unknown
    model. Not a :class:`VlmError`, so it stops the run with a clear message instead of
    leaving every field flagged as if the model were down."""


# HTTP statuses that retrying cannot fix: the request or the setup is wrong.
# The setup is wrong: the key (401), access to the model (403), the model's name (404). Every
# request would fail the same way, so the run stops. Anything else, a 400, 413 or 422 included,
# is about this one request (too many images, a schema the model refused): the fields it asked
# about get VLM_REVIEW_FAILED and the run goes on.
_SETUP_MISTAKES = frozenset({401, 403, 404})


def provider_error(exc: Exception, provider: str) -> VlmError | VlmConfigError:
    """What a provider SDK's exception means here: a setup mistake, or a failed request."""
    status = getattr(exc, "status_code", None)
    if status is None:
        status = getattr(getattr(exc, "response", None), "status_code", None)
    message = f"{provider} call failed: {type(exc).__name__}: {exc}"
    return VlmConfigError(message) if status in _SETUP_MISTAKES else VlmError(message)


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
    # What is being asked, as the agent that asks it sees it: the kind of request, the prompt
    # template, and which fields or pages it shows. A recorded answer (the hand-off provider)
    # is replayed by this rather than by the exact pixels and wording, so a library update
    # that changes a crop's bytes, or a reworded issue message, still finds its answer. Empty:
    # replayed by the full fingerprint.
    replay: tuple[Any, ...] = ()
    # The form the document is (its template id): which form's typed functions answer it, for
    # a provider that has some (BAML). Empty: no form in particular.
    template_id: str = ""

    def fingerprint(self, *extra: Any) -> str:
        """Stable hash of everything that affects the answer (the response cache's key)."""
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

    def replay_key(self, *extra: Any) -> str:
        """The key a recorded answer is kept under: the question, not its exact bytes."""
        if not self.replay:
            return self.fingerprint(*extra)
        payload = json.dumps(
            {
                "schema_name": self.schema_name,
                "system": hashlib.sha256(self.system.encode()).hexdigest(),
                "replay": self.replay,
                "extra": extra,
            },
            sort_keys=True,
            default=str,
        )
        return hashlib.sha256(payload.encode()).hexdigest()


def prompt_hash(text: str) -> str:
    """A short hash of a prompt template: editing the template asks the question anew."""
    return hashlib.sha256(text.encode()).hexdigest()[:12]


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


def _no_constant(name: str) -> float:
    raise VlmError(f"model returned {name}, which is not JSON (a number must be finite)")


def parse_json_object(text: str) -> dict[str, Any]:
    """Parse a JSON object, tolerating markdown fences or prose around it. ``NaN`` and
    ``Infinity`` (which Python's parser accepts) are refused: no value or confidence may be one,
    and a report holding one cannot be sent as JSON."""
    cleaned = _FENCE.sub("", text.strip())
    try:
        data = json.loads(cleaned, parse_constant=_no_constant)
    except json.JSONDecodeError:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start < 0 or end <= start:
            raise VlmError(f"model did not return JSON: {text[:200]!r}") from None
        try:
            data = json.loads(cleaned[start : end + 1], parse_constant=_no_constant)
        except json.JSONDecodeError as exc:
            raise VlmError(f"model returned malformed JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise VlmError("model returned JSON that is not an object")
    return data


def key_in(config: VlmConfig, *fallback: str) -> bool:
    """Whether a provider's key is set: ``vlm.api_key_env`` decides when set; otherwise any of
    the provider's usual variables."""
    names = [config.api_key_env] if config.api_key_env else list(fallback)
    return any(os.environ.get(name) for name in names)
