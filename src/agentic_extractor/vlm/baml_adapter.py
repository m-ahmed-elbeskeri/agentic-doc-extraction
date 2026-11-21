"""BAML provider (optional extra ``[baml]``): typed functions + schema-aligned parsing.

Each extraction group maps to a typed BAML function defined in ``baml_src/functions.baml``
(e.g. ``ExtractDonorDetails -> DonorDetails``). BAML renders the output format into the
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
from agentic_extractor.vlm.base import VlmClient, VlmError, VlmRequest, VlmResponse

FUNCTIONS = {
    "extract_trust_registration_details": "ExtractTrustRegistrationDetails",
    "extract_donor_details": "ExtractDonorDetails",
    "extract_trustee_details": "ExtractTrusteeDetails",
    "extract_beneficiary_details": "ExtractBeneficiaryDetails",
    "extract_nominated_bank_account": "ExtractNominatedBankAccount",
    "extract_security_information": "ExtractSecurityInformation",
    "extract_data_privacy_statement": "ExtractDataPrivacyStatement",
    "review": "ReviewFields",
}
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
        return (self.provider, self.model, self.config.base_url)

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
        name = FUNCTIONS.get(request.schema_name)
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
            raise VlmError(f"BAML {name} failed: {exc}") from exc
        data = _plain(result)
        key = "reviews" if name == "ReviewFields" else request.schema_name.removeprefix("extract_")
        usage = getattr(getattr(collector, "last", None), "usage", None)
        tokens = {
            "input_tokens": int(getattr(usage, "input_tokens", 0) or 0),
            "output_tokens": int(getattr(usage, "output_tokens", 0) or 0),
        }
        return VlmResponse({key: data}, self.model, tokens)
