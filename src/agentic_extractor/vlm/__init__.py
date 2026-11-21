"""Vision-language-model providers behind one interface (:class:`VlmClient`)."""

from __future__ import annotations

import os
from pathlib import Path

from agentic_extractor.config import VlmConfig
from agentic_extractor.vlm.base import (
    VlmClient,
    VlmError,
    VlmImage,
    VlmRefusal,
    VlmRequest,
    VlmResponse,
)
from agentic_extractor.vlm.cache import CachingVlm
from agentic_extractor.vlm.traced import TracedVlm

__all__ = [
    "VlmClient",
    "VlmError",
    "VlmImage",
    "VlmRefusal",
    "VlmRequest",
    "VlmResponse",
    "create_vlm_client",
    "credentials_available",
]


def credentials_available(config: VlmConfig) -> bool:
    """Best-effort check used by ``strategy: auto`` to decide hybrid vs rules."""
    if config.provider == "handoff":  # answers come from files, not an API
        return True
    if config.api_key_env:
        return bool(os.environ.get(config.api_key_env))
    if config.provider == "anthropic":
        if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
            return True
        # `ant auth login` stores an OAuth profile the SDK picks up automatically.
        return (Path.home() / ".config" / "anthropic").is_dir()
    if config.base_url:  # a local OpenAI-compatible / Ollama server needs no key
        return True
    if config.provider == "baml":
        from agentic_extractor.vlm.baml_adapter import DEFAULT_KEY_ENV

        env_name = DEFAULT_KEY_ENV.get(config.baml_provider)
        return bool(env_name and os.environ.get(env_name))
    try:
        import litellm
    except ImportError:
        return False
    env = litellm.validate_environment(model=config.model)
    return bool(env.get("keys_in_environment"))


def create_vlm_client(config: VlmConfig, *, capture_content: bool = False) -> VlmClient:
    client: VlmClient
    if config.provider == "anthropic":
        from agentic_extractor.vlm.anthropic_client import AnthropicVlm

        client = AnthropicVlm(config)
    elif config.provider == "litellm":
        from agentic_extractor.vlm.litellm_client import LiteLlmVlm

        client = LiteLlmVlm(config)
    elif config.provider == "baml":
        from agentic_extractor.vlm.baml_adapter import BamlVlm

        client = BamlVlm(config)
    elif config.provider == "handoff":
        from agentic_extractor.vlm.handoff import HandoffVlm

        # The answer files are the cache: nothing to bill, nothing to re-ask.
        return TracedVlm(HandoffVlm(config), capture_content=capture_content)
    else:  # pragma: no cover - guarded by the config Literal
        raise ValueError(f"unknown VLM provider {config.provider!r}")
    if config.cache_dir:
        client = CachingVlm(client, config.cache_dir)
    return TracedVlm(client, capture_content=capture_content)
