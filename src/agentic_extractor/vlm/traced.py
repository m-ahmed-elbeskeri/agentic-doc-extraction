"""Wraps any VLM client in an LLM span (OpenInference + OpenTelemetry GenAI attributes)."""

from __future__ import annotations

import json
from typing import Any

from agentic_extractor.tracing import span
from agentic_extractor.vlm.base import VlmClient, VlmRequest, VlmResponse


class TracedVlm(VlmClient):
    def __init__(self, inner: VlmClient, *, capture_content: bool = False) -> None:
        self.inner = inner
        self.provider = inner.provider
        self.model = inner.model
        self.capture_content = capture_content

    def cache_identity(self) -> tuple[Any, ...]:
        return self.inner.cache_identity()

    def close(self) -> None:
        self.inner.close()

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        attrs: dict[str, Any] = {
            "gen_ai.operation.name": "chat",
            "gen_ai.system": self.provider,
            "gen_ai.request.model": self.model,
            "llm.model_name": self.model,
            "llm.provider": self.provider,
            "agx.schema": request.schema_name,
            "agx.images": len(request.images),
        }
        with span(f"vlm.{request.schema_name}", "LLM", **attrs) as current:
            response = self.inner.complete_json(request)
            tokens_in = response.usage.get("input_tokens", 0)
            tokens_out = response.usage.get("output_tokens", 0)
            current.set_attribute("gen_ai.response.model", response.model)
            current.set_attribute("gen_ai.usage.input_tokens", tokens_in)
            current.set_attribute("gen_ai.usage.output_tokens", tokens_out)
            current.set_attribute("llm.token_count.prompt", tokens_in)
            current.set_attribute("llm.token_count.completion", tokens_out)
            current.set_attribute("agx.cached", response.cached)
            if self.capture_content:
                current.set_attribute("input.value", request.prompt)
                current.set_attribute("output.value", json.dumps(response.data)[:20000])
            return response
