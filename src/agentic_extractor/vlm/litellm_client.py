"""Any VLM through LiteLLM (optional extra ``[litellm]``).

One config switch reaches OpenAI, Gemini, Bedrock, Vertex, Azure, Mistral, or a local
server (Ollama / vLLM / LM Studio), e.g.::

    vlm:
      provider: litellm
      model: ollama/qwen2.5vl:7b        # or gpt-4.1, gemini/gemini-2.5-pro, ...
      base_url: http://localhost:11434
"""

from __future__ import annotations

import os
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.vlm.base import (
    VlmClient,
    VlmError,
    VlmRequest,
    VlmResponse,
    parse_json_object,
    provider_error,
)


def import_litellm() -> Any:
    """LiteLLM, imported without its side effect: in its default "DEV" mode it loads a ``.env``
    from the current folder into the environment on import (API keys included), which would
    bypass the project's own ``.env`` handling and reach a process that never asked for it."""
    os.environ.setdefault("LITELLM_MODE", "PRODUCTION")
    import litellm

    return litellm


class LiteLlmVlm(VlmClient):
    provider = "litellm"

    def __init__(self, config: VlmConfig, completion: Any | None = None) -> None:
        self.config = config
        self.model = config.model
        if completion is None:
            try:
                litellm = import_litellm()
            except ImportError as exc:  # pragma: no cover - optional extra
                raise VlmError(
                    "vlm.provider=litellm needs `pip install agentic-extractor[litellm]`"
                ) from exc
            litellm.drop_params = True  # ignore params a provider does not support
            completion = litellm.completion
        self._completion = completion

    def cache_identity(self) -> tuple[Any, ...]:
        return (
            self.provider,
            self.model,
            self.config.base_url,
            self.config.temperature,
            sorted(self.config.litellm_options.items()),
        )

    def build_params(self, request: VlmRequest) -> dict[str, Any]:
        content: list[dict[str, Any]] = []
        for image in request.images:
            content.append({"type": "text", "text": image.label})
            content.append(
                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{image.b64}"}}
            )
        content.append({"type": "text", "text": request.prompt})
        params: dict[str, Any] = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": request.system},
                {"role": "user", "content": content},
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": request.schema_name,
                    "schema": request.schema,
                    "strict": True,
                },
            },
            "max_tokens": self.config.max_tokens,
            "timeout": self.config.timeout_s,
            "num_retries": self.config.max_retries,
        }
        if self.config.base_url:
            params["api_base"] = self.config.base_url
        if self.config.api_key_env:
            params["api_key"] = os.environ.get(self.config.api_key_env)
        if self.config.temperature is not None:
            params["temperature"] = self.config.temperature
        params.update(self.config.litellm_options)
        return params

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        try:
            response = self._completion(**self.build_params(request))
        except Exception as exc:  # LiteLLM maps every provider's errors to its own types
            raise provider_error(exc, "LiteLLM") from exc
        choice = response.choices[0]
        if getattr(choice, "finish_reason", None) == "length":
            raise VlmError("response truncated; raise vlm.max_tokens")
        text = choice.message.content
        if not text:
            raise VlmError("empty response from model")
        usage_obj = getattr(response, "usage", None)
        usage = {
            "input_tokens": int(getattr(usage_obj, "prompt_tokens", 0) or 0),
            "output_tokens": int(getattr(usage_obj, "completion_tokens", 0) or 0),
        }
        return VlmResponse(
            parse_json_object(text), str(getattr(response, "model", self.model)), usage
        )
