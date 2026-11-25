"""BAML provider (optional extra ``[baml]``): typed functions + schema-aligned parsing.

Each extraction group maps to a typed BAML function defined in ``baml_src/functions.baml``
(e.g. ``ExtractDonorDetails -> DonorDetails``), named by its form
(``FormContract.baml_functions``). BAML renders the output format into the
prompt and parses the reply with schema-aligned parsing, which repairs and coerces imperfect
JSON (trailing prose, unquoted keys, "yes" for true...) into the declared types instead of
failing - a useful safety net for smaller or local VLMs.

The model is chosen at runtime from the app config through a ``ClientRegistry``::

    vlm: {provider: baml, baml_provider: anthropic, model: claude-opus-5-5}
    vlm: {provider: baml, baml_provider: openai-generic, model: qwen2.5vl:7b,
          base_url: http://localhost:11434/v1}
"""

from __future__ import annotations

import os
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.forms import form_contract, forms
from agentic_extractor.vlm.base import VlmClient, VlmError, VlmRequest, VlmResponse, provider_error

# Request schema name -> BAML function, for the requests every form makes.
GENERIC_FUNCTIONS: dict[str, str] = {"review": "ReviewFields"}


def baml_function(request_name: str, template_id: str = "") -> str | None:
    """The BAML function that answers ``request_name``: a generic one, or the one the form
    names for it (``FormContract.baml_functions``); None if none does.

    The request's form (``template_id``) is asked; without one every form is, and two forms
    naming different functions for one request is an error rather than a guess.
    """
    if request_name in GENERIC_FUNCTIONS:
        return GENERIC_FUNCTIONS[request_name]
    if template_id:
        return form_contract(template_id).baml_functions.get(request_name)
    named = {f.baml_functions[request_name] for f in forms() if request_name in f.baml_functions}
    if len(named) > 1:
        raise VlmError(f"forms name different BAML functions for {request_name!r}: {sorted(named)}")
    return next(iter(named), None)


DEFAULT_KEY_ENV = {
    "anthropic": "ANTHROPIC_API_KEY",
    "openai": "OPENAI_API_KEY",
    "google-ai": "GOOGLE_API_KEY",
}


def _plain(value: Any) -> Any:
    if isinstance(value, list):
        return [_plain(v) for v in value]
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    return value


class BamlVlm(VlmClient):
    provider = "baml"

    def __init__(self, config: VlmConfig, functions: Any | None = None) -> None:
        try:
            import baml_py
        except ImportError as exc:  # pragma: no cover - optional extra
            raise VlmError("vlm.provider=baml needs `pip install agentic-extractor[baml]`") from exc
        self._baml = baml_py
        self.config = config
        self.model = f"{config.baml_provider}/{config.model}"
        if functions is None:
            from agentic_extractor.vlm.baml_client import b

            functions = b
        self._b = functions
        self.registry = self._registry(config)

    def cache_identity(self) -> tuple[Any, ...]:
        # Every setting that can change the answer: switching BAML backends re-asks.
        return (
            self.provider,
            self.model,
            self.config.baml_provider,
            self.config.base_url,
            self.config.max_tokens,
        )

    def _registry(self, cfg: VlmConfig) -> Any:
        options: dict[str, Any] = {"model": cfg.model}
        if cfg.baml_provider == "anthropic":
            options["max_tokens"] = cfg.max_tokens
        if cfg.base_url:
            options["base_url"] = cfg.base_url
        key_env = cfg.api_key_env or DEFAULT_KEY_ENV.get(cfg.baml_provider)
        if key_env and os.environ.get(key_env):
            options["api_key"] = os.environ[key_env]
        registry = self._baml.ClientRegistry()
        registry.add_llm_client(name="Runtime", provider=cfg.baml_provider, options=options)
        registry.set_primary("Runtime")
        return registry

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        name = baml_function(request.schema_name, request.template_id)
        if name is None:
            raise VlmError(f"no BAML function for request {request.schema_name!r}")
        images = [self._baml.Image.from_base64("image/png", img.b64) for img in request.images]
        labels = ", ".join(img.label.rstrip(":") for img in request.images)
        context = (
            f"{request.prompt}\n\nAttached images, in order: {labels}."
            if labels
            else request.prompt
        )
        collector = self._baml.Collector(name="agx")
        try:
            result = getattr(self._b, name)(
                system=request.system,
                pages=images,
                context=context,
                baml_options={"client_registry": self.registry, "collectors": [collector]},
            )
        except Exception as exc:  # BAML raises its own validation / client error types
            raise provider_error(exc, f"BAML {name}") from exc
        # A review answers a list; a section's function its values and its confidence (a
        # ``<Section>Reading``), as the other providers' answers have them.
        data = {"reviews": _plain(result)} if name == "ReviewFields" else _plain(result)
        usage = getattr(getattr(collector, "last", None), "usage", None)
        tokens = {
            "input_tokens": int(getattr(usage, "input_tokens", 0) or 0),
            "output_tokens": int(getattr(usage, "output_tokens", 0) or 0),
        }
        return VlmResponse(data, self.model, tokens)
