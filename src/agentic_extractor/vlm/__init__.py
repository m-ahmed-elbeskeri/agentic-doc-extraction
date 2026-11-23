"""Vision-language-model providers behind one interface (:class:`VlmClient`)."""

from __future__ import annotations

import hashlib
import os
import threading
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.errors import VlmConfigError
from agentic_extractor.plugins import Registry
from agentic_extractor.vlm.anthropic_client import anthropic_missing_credentials, anthropic_ready
from agentic_extractor.vlm.base import (
    VlmClient,
    VlmError,
    VlmImage,
    VlmRefusal,
    VlmRequest,
    VlmResponse,
    key_in,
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
    "provider_key_vars",
    "providers",
    "register_provider",
    "shared_vlm_client",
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
    # The environment variables its keys are read from, each with what it is for: the web
    # app's Settings page lists them so they can be set there (a plug-in's too).
    key_vars: tuple[tuple[str, str], ...] = ()


PROVIDERS: Registry[Provider] = Registry("a VLM provider")


def register_provider(name: str, provider: Provider, *, replace: bool = False) -> None:
    """Make ``vlm.provider: <name>`` use ``provider``. A name already taken (a built-in, or
    another plug-in's) is an error unless ``replace`` is set, as for ``register_form``."""
    PROVIDERS.register(name, provider, replace=replace)


def provider_key_vars() -> list[tuple[str, str]]:
    """Every registered provider's key variables (name, what it is for), each name once, in
    the order the providers were registered."""
    seen: dict[str, str] = {}
    for provider in PROVIDERS.items():
        for name, help_text in provider.key_vars:
            seen.setdefault(name, help_text)
    return list(seen.items())


def providers() -> list[str]:
    """Every registered provider name, for config validation and the web app's choices."""
    return PROVIDERS.names()


def _provider(config: VlmConfig) -> Provider:
    found = PROVIDERS.get(config.provider)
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


# One client per configuration for the whole process, as the OCR engine is shared: the server
# runs a pipeline per job, and each building its own SDK client would open a connection pool
# per job and never close it. Past SHARED_CLIENTS the oldest is dropped, not closed: a long
# eval may still be using it, and its SDK client closes its connections once nothing holds it.
SHARED_CLIENTS = 8
_SHARED: OrderedDict[str, VlmClient] = OrderedDict()
_SHARED_LOCK = threading.Lock()


def _credentials_seen(config: VlmConfig) -> str:
    """A digest of the keys a client is built with, never the keys: a key changed on the
    Settings page makes a new client, not the old one with the old key."""
    names = sorted(n for n in os.environ if n.endswith(("_API_KEY", "_AUTH_TOKEN")))
    if config.api_key_env:
        names.append(config.api_key_env)
    seen = "\n".join(f"{n}={os.environ.get(n, '')}" for n in names)
    return hashlib.sha256(seen.encode()).hexdigest()


def shared_vlm_client(config: VlmConfig, *, capture_content: bool = False) -> VlmClient:
    """The process's client for ``config`` (built on first use): every pipeline with the same
    model settings, tracing choice and keys shares one."""
    key = f"{config.model_dump_json()}|{capture_content}|{_credentials_seen(config)}"
    with _SHARED_LOCK:
        client = _SHARED.get(key)
        if client is not None:
            _SHARED.move_to_end(key)
            return client
        client = create_vlm_client(config, capture_content=capture_content)
        _SHARED[key] = client
        while len(_SHARED) > SHARED_CLIENTS:
            _SHARED.popitem(last=False)
        return client


def create_vlm_client(config: VlmConfig, *, capture_content: bool = False) -> VlmClient:
    provider = _provider(config)
    client = provider.build(config)
    if provider.cached and config.cache_dir:
        client = CachingVlm(client, config.cache_dir)
    return TracedVlm(client, capture_content=capture_content)


# ------------------------------------------------------------------ the built-in providers
# Each is imported when built, so a provider's SDK is needed only by those who choose it.
def _anthropic(config: VlmConfig) -> VlmClient:
    from agentic_extractor.vlm.anthropic_client import AnthropicVlm

    return AnthropicVlm(config)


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
        return key_in(config)
    if config.base_url:  # a local OpenAI-compatible / Ollama server needs no key
        return True
    model = (config.model or "").lower()
    provider = model.split("/", 1)[0] if "/" in model else model
    for prefix, names in _LITELLM_KEYS.items():
        if provider.startswith(prefix):
            return key_in(config, *names)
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
    return key_in(config, *([env_name] if env_name else []))


def _handoff(config: VlmConfig) -> VlmClient:
    from agentic_extractor.vlm.handoff import HandoffVlm

    return HandoffVlm(config)


register_provider(
    "anthropic",
    Provider(
        _anthropic,
        anthropic_ready,
        missing_credentials=anthropic_missing_credentials,
        key_vars=(
            (
                "ANTHROPIC_API_KEY",
                "Claude: the default vision model (provider anthropic, or BAML with anthropic).",
            ),
        ),
    ),
)
register_provider(
    "litellm",
    Provider(
        _litellm,
        _litellm_ready,
        key_vars=(
            ("OPENAI_API_KEY", "OpenAI models through LiteLLM or BAML."),
            ("GEMINI_API_KEY", "Gemini models through LiteLLM."),
        ),
    ),
)
register_provider(
    "baml",
    Provider(
        _baml,
        _baml_ready,
        key_vars=(
            ("ANTHROPIC_API_KEY", "Claude through BAML."),
            ("OPENAI_API_KEY", "OpenAI models through BAML."),
        ),
    ),
)
# Answers come from files, so there is nothing to bill and nothing to cache.
register_provider("handoff", Provider(_handoff, lambda config: True, cached=False))
