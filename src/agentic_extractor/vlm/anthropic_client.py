"""Claude via the official Anthropic SDK (default provider).

* Structured outputs (``output_config.format``) guarantee schema-shaped JSON.
* Adaptive thinking + configurable ``effort`` for hard handwriting.
* Server-side refusal fallback (``fallbacks="default"``) so a false-positive safety
  decline on personal data is retried on a fallback model instead of failing the run, sent
  only to the models that have it (``vlm/models.py``; Claude Haiku 5.5 does not).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.errors import VlmConfigError
from agentic_extractor.vlm.base import (
    VlmClient,
    VlmError,
    VlmRefusal,
    VlmRequest,
    VlmResponse,
    key_in,
    parse_json_object,
    provider_error,
)
from agentic_extractor.vlm.models import options_for

FALLBACK_BETA = "server-side-fallback-2026-07-01"


def anthropic_ready(config: VlmConfig) -> bool:
    """Whether a key is set. An OAuth profile from `ant auth login` (~/.config/anthropic) still
    works when a profile names this provider (the SDK picks it up when the client is built), but
    a folder alone is no proof of live credentials: `strategy: auto` must not bet on it."""
    return key_in(config, "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")


def anthropic_missing_credentials(config: VlmConfig) -> str | None:
    """Why the provider cannot run here, or None when it may (a key, or a login profile)."""
    if anthropic_ready(config):
        return None
    if not config.api_key_env and (Path.home() / ".config" / "anthropic").is_dir():
        return None  # an `ant auth login` profile: the SDK uses it
    where = config.api_key_env or "ANTHROPIC_API_KEY"
    return (
        f"no credentials for vlm.provider anthropic (model {config.model}): set {where}, "
        "or run `ant auth login`, or use the rules strategy"
    )


class AnthropicVlm(VlmClient):
    provider = "anthropic"

    def __init__(self, config: VlmConfig, client: Any | None = None) -> None:
        self.config = config
        self.model = config.model
        if client is None:
            # Checked before the SDK is built: without a key or a login profile it would fail
            # only at the first request, with an untyped error.
            if (why := anthropic_missing_credentials(config)) is not None:
                raise VlmConfigError(why)
            import anthropic

            kwargs: dict[str, Any] = {
                "timeout": config.timeout_s,
                "max_retries": config.max_retries,
            }
            if config.base_url:
                kwargs["base_url"] = config.base_url
            if config.api_key_env:
                kwargs["api_key"] = os.environ.get(config.api_key_env)
            client = anthropic.Anthropic(**kwargs)
        self._client = client

    def close(self) -> None:
        """Close the SDK client's connection pool."""
        closing = getattr(self._client, "close", None)
        if callable(closing):
            closing()

    def cache_identity(self) -> tuple[Any, ...]:
        # Every setting that can change the answer; a change asks the model again.
        return (
            self.provider,
            self.model,
            self.config.effort,
            self.config.thinking,
            self.config.max_tokens,
            self.config.base_url,
            self.config.refusal_fallbacks,
        )

    def build_params(self, request: VlmRequest) -> dict[str, Any]:
        content: list[dict[str, Any]] = []
        for image in request.images:
            content.append({"type": "text", "text": image.label})
            content.append(
                {
                    "type": "image",
                    "source": {"type": "base64", "media_type": "image/png", "data": image.b64},
                }
            )
        content.append({"type": "text", "text": request.prompt})
        output_config: dict[str, Any] = {
            "format": {"type": "json_schema", "schema": request.schema}
        }
        if self.config.effort:
            output_config["effort"] = self.config.effort
        params: dict[str, Any] = {
            "model": self.model,
            "max_tokens": self.config.max_tokens,
            "system": request.system,
            "messages": [{"role": "user", "content": content}],
            "output_config": output_config,
        }
        if self.config.thinking:
            params["thinking"] = {"type": self.config.thinking}
        return params

    @property
    def sends_fallbacks(self) -> bool:
        """Whether requests ask for the server-side refusal fallback: the profile wants it
        (``vlm.refusal_fallbacks``) and the model has it."""
        return self.config.refusal_fallbacks and options_for(self.model).server_fallbacks

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        params = self.build_params(request)
        try:
            if self.sends_fallbacks:
                response = self._client.beta.messages.create(
                    betas=[FALLBACK_BETA], fallbacks="default", **params
                )
            else:
                response = self._client.messages.create(**params)
        except Exception as exc:  # after the SDK's own retries
            raise provider_error(exc, "Anthropic API") from exc

        if response.stop_reason == "refusal":
            details = getattr(response, "stop_details", None)
            category = getattr(details, "category", None) if details else None
            raise VlmRefusal(f"model declined the request (category={category})")
        if response.stop_reason == "max_tokens":
            raise VlmError("response truncated at max_tokens; raise vlm.max_tokens")
        text = next((b.text for b in response.content if b.type == "text"), None)
        if text is None:
            raise VlmError(f"no text block in response (stop_reason={response.stop_reason})")
        usage = {
            "input_tokens": int(getattr(response.usage, "input_tokens", 0) or 0),
            "output_tokens": int(getattr(response.usage, "output_tokens", 0) or 0),
        }
        return VlmResponse(parse_json_object(text), str(response.model), usage)
