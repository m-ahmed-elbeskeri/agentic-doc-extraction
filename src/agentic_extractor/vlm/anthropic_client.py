"""Claude via the official Anthropic SDK (default provider).

* Structured outputs (``output_config.format``) guarantee schema-shaped JSON.
* Adaptive thinking + configurable ``effort`` for hard handwriting.
* Server-side refusal fallback (``fallbacks="default"``) so a false-positive safety
  decline on personal data is retried on a fallback model instead of failing the run.
"""

from __future__ import annotations

import os
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.vlm.base import (
    VlmClient,
    VlmError,
    VlmRefusal,
    VlmRequest,
    VlmResponse,
    parse_json_object,
)

FALLBACK_BETA = "server-side-fallback-2026-07-01"


class AnthropicVlm(VlmClient):
    provider = "anthropic"

    def __init__(self, config: VlmConfig, client: Any | None = None) -> None:
        self.config = config
        self.model = config.model
        if client is None:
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

    def cache_identity(self) -> tuple[Any, ...]:
        return (self.provider, self.model, self.config.effort, self.config.thinking)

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

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        params = self.build_params(request)
        if self.config.refusal_fallbacks:
            response = self._client.beta.messages.create(
                betas=[FALLBACK_BETA], fallbacks="default", **params
            )
        else:
            response = self._client.messages.create(**params)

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
