"""Vision-language-model providers behind one interface (:class:`VlmClient`)."""

from __future__ import annotations

import os
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.plugins import load_plugins
from agentic_extractor.vlm.base import (
    VlmClient,
    VlmConfigError,
    VlmError,
    VlmImage,
    VlmRefusal,
    VlmRequest,
    VlmResponse,
)
from agentic_extractor.vlm.cache import CachingVlm
from agentic_extractor.vlm.traced import TracedVlm

__all__ = [
    "LazyVlm",
    "Provider",
    "VlmClient",
    "VlmConfigError",
    "VlmError",
    "VlmImage",
    "VlmRefusal",
    "VlmRequest",
    "VlmResponse",
    "create_vlm_client",
    "credentials_available",
    "missing_credentials",
    "providers",
    "register_provider",
]


class LazyVlm(VlmClient):
    """A client that is built on its first request (by ``build``), once, thread-safely."""

    def __init__(self, build: Callable[[], VlmClient], provider: str, model: str) -> None:
        self._build = build
        self.provider = provider
        self.model = model
        self._client: VlmClient | None = None
        self._lock = threading.Lock()

    def _inner(self) -> VlmClient:
        with self._lock:
            if self._client is None:
                self._client = self._build()
            return self._client

    def cache_identity(self) -> tuple[Any, ...]:
        return self._inner().cache_identity()

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        return self._inner().complete_json(request)


@dataclass(frozen=True)
class Provider:
    """How to build a ``vlm.provider`` and whether it can run here.

    ``has_credentials`` is the best-effort check ``strategy: auto`` uses to choose hybrid over
    the offline strategy. ``missing_credentials``, where a provider can tell for sure, says why
    a profile that names it cannot run at all (no key anywhere), so the run stops before it
    starts instead of leaving every field unreviewed. ``cached`` wraps the client in the
    on-disk response cache.
    """

    build: Callable[[VlmConfig], VlmClient]
    has_credentials: Callable[[VlmConfig], bool]
    cached: bool = True
    missing_credentials: Callable[[VlmConfig], str | None] | None = None


_PROVIDERS: dict[str, Provider] = {}


def register_provider(name: str, provider: Provider, *, replace: bool = False) -> None:
    """Make ``vlm.provider: <name>`` use ``provider``. A name already taken (a built-in, or
    another plug-in's) is an error unless ``replace`` is set, as for ``register_form``."""
    if name in _PROVIDERS and not replace:
        raise ValueError(
            f"a VLM provider named {name!r} is already registered: give yours its own name, "
            "or pass replace=True"
        )
    _PROVIDERS[name] = provider


def providers() -> list[str]:
    """Every registered provider name, for config validation and the web app's choices."""
    load_plugins()
    return list(_PROVIDERS)


def _provider(config: VlmConfig) -> Provider:
    load_plugins()
    found = _PROVIDERS.get(config.provider)
    if found is None:
        raise ValueError(f"unknown VLM provider {config.provider!r}; registered: {providers()}")
    return found


def credentials_available(config: VlmConfig) -> bool:
    """Best-effort check used by ``strategy: auto`` to decide hybrid vs rules."""
    return _provider(config).has_credentials(config)


def missing_credentials(config: VlmConfig) -> str | None:
    """Why the provider cannot run at all here (no credentials of any kind), or None when it
    may (or cannot tell: then the first request says)."""
    check = _provider(config).missing_credentials
    return check(config) if check else None


def create_vlm_client(config: VlmConfig, *, capture_content: bool = False) -> VlmClient:
    provider = _provider(config)
    client = provider.build(config)
    if provider.cached and config.cache_dir:
        client = CachingVlm(client, config.cache_dir)
    return TracedVlm(client, capture_content=capture_content)


# ------------------------------------------------------------------ the built-in providers
# Each is imported when built, so a provider's SDK is needed only by those who choose it.
def _key_in(config: VlmConfig, *fallback: str) -> bool:
    """``vlm.api_key_env`` decides when set; otherwise any of the provider's usual variables."""
    names = [config.api_key_env] if config.api_key_env else list(fallback)
    return any(os.environ.get(name) for name in names)


def _anthropic(config: VlmConfig) -> VlmClient:
    from agentic_extractor.vlm.anthropic_client import AnthropicVlm

    return AnthropicVlm(config)


def _anthropic_ready(config: VlmConfig) -> bool:
    # An explicit key only. An OAuth profile from `ant auth login` (~/.config/anthropic) still
    # works when a profile names this provider (the SDK picks it up when the client is built),
    # but a folder alone is no proof of live credentials: `strategy: auto` must not bet on it.
    return _key_in(config, "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")


def _anthropic_missing(config: VlmConfig) -> str | None:
    if _anthropic_ready(config):
        return None
    if not config.api_key_env and (Path.home() / ".config" / "anthropic").is_dir():
        return None  # an `ant auth login` profile: the SDK uses it
    where = config.api_key_env or "ANTHROPIC_API_KEY"
    return (
        f"no credentials for vlm.provider anthropic (model {config.model}): set {where}, "
        "or run `ant auth login`, or use the rules strategy"
    )


def _litellm(config: VlmConfig) -> VlmClient:
    from agentic_extractor.vlm.litellm_client import LiteLlmVlm

    return LiteLlmVlm(config)


# The key LiteLLM reads for a model, by the provider its name starts with ("gemini/...") or,
# for an OpenAI or Claude model named bare, its family: known without importing LiteLLM, whose
# import takes seconds (the web app asks on every /api/meta). Anything else asks LiteLLM.
_LITELLM_KEYS: dict[str, tuple[str, ...]] = {
    "openai": ("OPENAI_API_KEY",),
    "gpt-": ("OPENAI_API_KEY",),
    "o1": ("OPENAI_API_KEY",),
    "o3": ("OPENAI_API_KEY",),
    "o4": ("OPENAI_API_KEY",),
    "anthropic": ("ANTHROPIC_API_KEY",),
    "claude": ("ANTHROPIC_API_KEY",),
    "gemini": ("GEMINI_API_KEY", "GOOGLE_API_KEY"),
    "mistral": ("MISTRAL_API_KEY",),
    "groq": ("GROQ_API_KEY",),
}


def _litellm_ready(config: VlmConfig) -> bool:
    if config.api_key_env:
        return _key_in(config)
    if config.base_url:  # a local OpenAI-compatible / Ollama server needs no key
        return True
    model = (config.model or "").lower()
    provider = model.split("/", 1)[0] if "/" in model else model
    for prefix, names in _LITELLM_KEYS.items():
        if provider.startswith(prefix):
            return _key_in(config, *names)
    from agentic_extractor.vlm.litellm_client import import_litellm

    try:
        litellm = import_litellm()
    except ImportError:
        return False
    return bool(litellm.validate_environment(model=config.model).get("keys_in_environment"))


def _baml(config: VlmConfig) -> VlmClient:
    from agentic_extractor.vlm.baml_adapter import BamlVlm

    return BamlVlm(config)


def _baml_ready(config: VlmConfig) -> bool:
    from agentic_extractor.vlm.baml_adapter import DEFAULT_KEY_ENV

    if config.base_url and not config.api_key_env:
        return True
    env_name = DEFAULT_KEY_ENV.get(config.baml_provider)
    return _key_in(config, *([env_name] if env_name else []))


def _handoff(config: VlmConfig) -> VlmClient:
    from agentic_extractor.vlm.handoff import HandoffVlm

    return HandoffVlm(config)


register_provider(
    "anthropic", Provider(_anthropic, _anthropic_ready, missing_credentials=_anthropic_missing)
)
register_provider("litellm", Provider(_litellm, _litellm_ready))
register_provider("baml", Provider(_baml, _baml_ready))
# Answers come from files, so there is nothing to bill and nothing to cache.
register_provider("handoff", Provider(_handoff, lambda config: True, cached=False))
