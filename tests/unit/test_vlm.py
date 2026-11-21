"""VLM provider adapters, tested against fake SDK clients (no network)."""

from __future__ import annotations

import inspect
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import anthropic
import pytest

from agentic_extractor.config import VlmConfig
from agentic_extractor.vlm import VlmImage, VlmRefusal, VlmRequest, credentials_available
from agentic_extractor.vlm.anthropic_client import FALLBACK_BETA, AnthropicVlm
from agentic_extractor.vlm.base import VlmError, parse_json_object
from agentic_extractor.vlm.cache import CachingVlm
from agentic_extractor.vlm.litellm_client import LiteLlmVlm

REQUEST = VlmRequest(
    system="sys",
    prompt="extract",
    images=(VlmImage(b"\x89PNGfake", "Page 1:"),),
    schema={
        "type": "object",
        "properties": {"a": {"type": ["string", "null"]}},
        "required": ["a"],
        "additionalProperties": False,
    },
    schema_name="t",
)


class FakeMessages:
    def __init__(self, response: Any) -> None:
        self.response = response
        self.calls: list[dict[str, Any]] = []

    def create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        return self.response


def anthropic_response(text: str, stop: str = "end_turn") -> Any:
    return SimpleNamespace(
        stop_reason=stop,
        stop_details=None,
        model="claude-opus-5-5",
        content=[
            SimpleNamespace(type="thinking", thinking=""),
            SimpleNamespace(type="text", text=text),
        ],
        usage=SimpleNamespace(input_tokens=1200, output_tokens=40),
    )


def fake_anthropic(text: str, stop: str = "end_turn") -> SimpleNamespace:
    msgs = FakeMessages(anthropic_response(text, stop))
    return SimpleNamespace(messages=msgs, beta=SimpleNamespace(messages=msgs))


def test_anthropic_request_shape_uses_structured_outputs_and_fallbacks() -> None:
    client = fake_anthropic('{"a": "x"}')
    resp = AnthropicVlm(VlmConfig(), client).complete_json(REQUEST)
    assert resp.data == {"a": "x"}
    assert resp.usage == {"input_tokens": 1200, "output_tokens": 40}
    call = client.beta.messages.calls[0]
    assert call["model"] == "claude-opus-5-5"
    assert call["betas"] == [FALLBACK_BETA] and call["fallbacks"] == "default"
    assert call["output_config"] == {
        "format": {"type": "json_schema", "schema": REQUEST.schema},
        "effort": "high",
    }
    assert call["thinking"] == {"type": "adaptive"}
    content = call["messages"][0]["content"]
    assert content[1]["type"] == "image" and content[1]["source"]["media_type"] == "image/png"
    assert content[-1] == {"type": "text", "text": "extract"}


def test_anthropic_without_fallbacks_uses_ga_endpoint() -> None:
    client = fake_anthropic('{"a": null}')
    AnthropicVlm(
        VlmConfig(refusal_fallbacks=False, effort=None, thinking=None), client
    ).complete_json(REQUEST)
    call = client.messages.calls[0]
    assert "betas" not in call and "thinking" not in call
    assert call["output_config"] == {"format": {"type": "json_schema", "schema": REQUEST.schema}}


@pytest.mark.parametrize(("stop", "exc"), [("refusal", VlmRefusal), ("max_tokens", VlmError)])
def test_anthropic_stop_reasons_raise(stop: str, exc: type[Exception]) -> None:
    with pytest.raises(exc):
        AnthropicVlm(VlmConfig(), fake_anthropic("{}", stop)).complete_json(REQUEST)


def test_installed_sdk_supports_the_parameters_we_send() -> None:
    sig = inspect.signature(anthropic.Anthropic(api_key="x").beta.messages.create)
    for name in ("fallbacks", "output_config", "thinking", "betas", "system"):
        assert name in sig.parameters, name


def test_litellm_request_shape() -> None:
    calls: list[dict[str, Any]] = []

    def completion(**kwargs: Any) -> Any:
        calls.append(kwargs)
        message = SimpleNamespace(content='```json\n{"a": "y"}\n```')
        return SimpleNamespace(
            choices=[SimpleNamespace(message=message, finish_reason="stop")],
            usage=SimpleNamespace(prompt_tokens=5, completion_tokens=2),
            model="ollama/qwen2.5vl",
        )

    cfg = VlmConfig(
        provider="litellm",
        model="ollama/qwen2.5vl",
        base_url="http://localhost:11434",
        temperature=0.0,
        litellm_options={"seed": 1},
    )
    resp = LiteLlmVlm(cfg, completion).complete_json(REQUEST)
    assert resp.data == {"a": "y"}
    call = calls[0]
    assert call["api_base"] == "http://localhost:11434"
    assert call["response_format"]["json_schema"]["schema"] == REQUEST.schema
    assert call["messages"][1]["content"][1]["image_url"]["url"].startswith(
        "data:image/png;base64,"
    )
    assert call["temperature"] == 0.0 and call["seed"] == 1


def test_cache_avoids_repeat_calls(tmp_path: Path) -> None:
    client = fake_anthropic('{"a": "z"}')
    cached = CachingVlm(AnthropicVlm(VlmConfig(), client), tmp_path)
    first, second = cached.complete_json(REQUEST), cached.complete_json(REQUEST)
    assert first.data == second.data == {"a": "z"}
    assert not first.cached and second.cached
    assert len(client.beta.messages.calls) == 1
    stored = json.loads(next(tmp_path.glob("*.json")).read_text("utf-8"))
    assert stored["data"] == {"a": "z"}


def test_fingerprint_depends_on_images_and_model() -> None:
    other = VlmRequest(
        REQUEST.system, REQUEST.prompt, (VlmImage(b"other", "Page 1:"),), REQUEST.schema
    )
    assert REQUEST.fingerprint("m1") != other.fingerprint("m1")
    assert REQUEST.fingerprint("m1") != REQUEST.fingerprint("m2")


@pytest.mark.parametrize(
    "text", ['{"a": 1}', '```json\n{"a": 1}\n```', 'Here you go: {"a": 1} done']
)
def test_parse_json_object_is_tolerant(text: str) -> None:
    assert parse_json_object(text) == {"a": 1}


def test_parse_json_object_rejects_garbage() -> None:
    with pytest.raises(VlmError):
        parse_json_object("no json here")


def test_credentials_detection(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    assert not credentials_available(VlmConfig())
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    assert credentials_available(VlmConfig())
    assert credentials_available(
        VlmConfig(provider="litellm", model="ollama/x", base_url="http://h")
    )
    monkeypatch.setenv("MY_KEY", "k")
    assert credentials_available(VlmConfig(api_key_env="MY_KEY"))


# ------------------------------------------------------------------ BAML provider
def test_baml_adapter_calls_typed_function_with_runtime_client() -> None:
    from agentic_extractor.vlm.baml_adapter import BamlVlm
    from agentic_extractor.vlm.baml_client import types as baml_types

    calls: list[dict[str, Any]] = []

    class FakeB:
        def ExtractDonorDetails(self, **kwargs: Any) -> Any:  # noqa: N802 - BAML naming
            calls.append(kwargs)
            return baml_types.DonorDetails(title=baml_types.Title.Mr, surname="Doe")

    cfg = VlmConfig(provider="baml", baml_provider="anthropic", model="claude-opus-5-5")
    request = VlmRequest("sys", "ctx", REQUEST.images, {}, "extract_donor_details")
    resp = BamlVlm(cfg, FakeB()).complete_json(request)
    assert resp.data["donor_details"]["title"] == "Mr"
    assert resp.data["donor_details"]["surname"] == "Doe"
    assert resp.model == "anthropic/claude-opus-5-5"
    call = calls[0]
    assert call["system"] == "sys"
    assert "Page 1" in call["context"]
    assert len(call["pages"]) == 1
    assert "client_registry" in call["baml_options"]


def test_baml_adapter_rejects_unknown_requests() -> None:
    from agentic_extractor.vlm.baml_adapter import BamlVlm

    cfg = VlmConfig(provider="baml")
    with pytest.raises(VlmError, match="no BAML function"):
        BamlVlm(cfg, object()).complete_json(REQUEST)


def test_every_extraction_group_has_a_baml_function() -> None:
    from agentic_extractor.template import load_template
    from agentic_extractor.vlm.baml_adapter import FUNCTIONS
    from agentic_extractor.vlm.baml_client import b

    for group in load_template("aj_bell_bare_trust").vlm_groups:
        name = FUNCTIONS[f"extract_{group.key}"]
        assert callable(getattr(b, name)), name
