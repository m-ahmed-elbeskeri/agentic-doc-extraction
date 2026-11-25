"""VLM provider adapters, tested against fake SDK clients (no network)."""

from __future__ import annotations

import inspect
import json
import os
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


@pytest.mark.parametrize("provider", ["anthropic", "litellm"])
def test_a_provider_error_becomes_a_vlm_error(provider: str) -> None:
    """The agents catch VlmError, so a network or rate-limit error leaves the offline values."""

    def down(**params: Any) -> Any:
        raise ConnectionError("connection reset")

    if provider == "anthropic":
        messages = SimpleNamespace(create=down)
        client: Any = AnthropicVlm(
            VlmConfig(), SimpleNamespace(messages=messages, beta=SimpleNamespace(messages=messages))
        )
    else:
        client = LiteLlmVlm(VlmConfig(provider="litellm", model="gpt-4.1"), completion=down)
    with pytest.raises(VlmError, match="connection reset"):
        client.complete_json(REQUEST)


def test_a_request_the_provider_will_never_accept_stops_the_run() -> None:
    """A bad key or an unknown model is a setup mistake, not a model that is down."""
    from agentic_extractor.errors import VlmConfigError

    class Unauthorised(Exception):
        status_code = 401

    def refuse(**params: Any) -> Any:
        raise Unauthorised("invalid x-api-key")

    messages = SimpleNamespace(create=refuse)
    client = AnthropicVlm(
        VlmConfig(), SimpleNamespace(messages=messages, beta=SimpleNamespace(messages=messages))
    )
    with pytest.raises(VlmConfigError, match="invalid x-api-key"):
        client.complete_json(REQUEST)


def test_anthropic_without_fallbacks_uses_ga_endpoint() -> None:
    client = fake_anthropic('{"a": null}')
    AnthropicVlm(
        VlmConfig(refusal_fallbacks=False, effort=None, thinking=None), client
    ).complete_json(REQUEST)
    call = client.messages.calls[0]
    assert "betas" not in call and "thinking" not in call
    assert call["output_config"] == {"format": {"type": "json_schema", "schema": REQUEST.schema}}


@pytest.mark.parametrize(
    ("model", "fallbacks"),
    [
        ("claude-opus-5-5", True),
        ("claude-sonnet-5-5", True),
        ("anthropic/claude-opus-5", True),  # a provider prefix is ignored
        ("claude-haiku-5-5", False),  # no server-side fallback: a fallbacks list is a 400
        ("claude-some-future-model", False),  # unknown: the conservative request
    ],
)
def test_fallbacks_are_sent_only_to_models_that_have_them(model: str, fallbacks: bool) -> None:
    client = fake_anthropic('{"a": null}')
    AnthropicVlm(VlmConfig(model=model), client).complete_json(REQUEST)
    [call] = client.messages.calls  # the beta and GA endpoints share one fake
    assert ("fallbacks" in call, "betas" in call) == (fallbacks, fallbacks)
    if fallbacks:
        assert call["betas"] == [FALLBACK_BETA] and call["fallbacks"] == "default"


@pytest.mark.parametrize("model", ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"])
def test_thinking_null_leaves_the_models_default_and_never_sends_disabled(model: str) -> None:
    """vlm.thinking: null sends no thinking value at all (each model then runs adaptive
    thinking); none of these models is ever sent thinking "disabled", which Opus 5.5 and
    Sonnet 5.5 refuse with a 400."""
    client = fake_anthropic('{"a": null}')
    AnthropicVlm(VlmConfig(model=model, thinking=None, effort=None), client).complete_json(REQUEST)
    [call] = client.messages.calls
    assert "thinking" not in call and "effort" not in call["output_config"]
    adaptive = fake_anthropic('{"a": null}')
    AnthropicVlm(VlmConfig(model=model), adaptive).complete_json(REQUEST)
    assert adaptive.messages.calls[0]["thinking"] == {"type": "adaptive"}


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


def test_a_damaged_cache_entry_is_asked_again(tmp_path: Path) -> None:
    client = fake_anthropic('{"a": "z"}')
    cached = CachingVlm(AnthropicVlm(VlmConfig(), client), tmp_path)
    cached.complete_json(REQUEST)
    entry = next(tmp_path.glob("*.json"))
    entry.write_text('{"data": ', encoding="utf-8")  # cut off mid-write
    again = cached.complete_json(REQUEST)
    assert again.data == {"a": "z"} and not again.cached
    assert len(client.beta.messages.calls) == 2
    assert json.loads(entry.read_text("utf-8"))["data"] == {"a": "z"}  # repaired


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


@pytest.mark.parametrize(
    "text", ['{"confidence": NaN}', '{"a": Infinity}', 'Here: {"a": -Infinity}']
)
def test_parse_json_object_refuses_numbers_json_does_not_have(text: str) -> None:
    """Python's parser takes NaN and Infinity; a model's answer may not hold them."""
    with pytest.raises(VlmError, match="not JSON"):
        parse_json_object(text)


def test_a_section_confidence_that_is_not_a_number_counts_as_unsure() -> None:
    from agentic_extractor.agents.vlm_extractor import section_confidence

    assert section_confidence({"confidence": float("nan")}) == 0.0
    assert section_confidence({"confidence": float("inf")}) == 0.0
    assert section_confidence({"confidence": 0.7}) == 0.7
    assert section_confidence({}) == 0.9  # none given: the fixed default


def test_parse_json_object_rejects_garbage() -> None:
    with pytest.raises(VlmError):
        parse_json_object("no json here")


def test_credentials_detection(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    assert not credentials_available(VlmConfig())
    (tmp_path / ".config" / "anthropic").mkdir(parents=True)  # a profile folder, maybe stale
    assert not credentials_available(VlmConfig())  # is not a key: auto stays offline
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    assert credentials_available(VlmConfig())
    assert credentials_available(
        VlmConfig(provider="litellm", model="ollama/x", base_url="http://h")
    )
    monkeypatch.setenv("MY_KEY", "k")
    assert credentials_available(VlmConfig(api_key_env="MY_KEY"))


# ------------------------------------------------------------------ BAML provider
def test_baml_adapter_calls_typed_function_with_runtime_client() -> None:
    pytest.importorskip("baml_py", reason="needs the baml extra")
    from agentic_extractor.vlm.baml_adapter import BamlVlm
    from agentic_extractor.vlm.baml_client import types as baml_types

    calls: list[dict[str, Any]] = []

    class FakeB:
        def ExtractDonorDetails(self, **kwargs: Any) -> Any:  # noqa: N802 - BAML naming
            calls.append(kwargs)
            donor = baml_types.DonorDetails(title=baml_types.Title.Mr, surname="Doe")
            return baml_types.DonorDetailsReading(donor_details=donor, confidence=0.8)

    cfg = VlmConfig(provider="baml", baml_provider="anthropic", model="claude-opus-5-5")
    request = VlmRequest("sys", "ctx", REQUEST.images, {}, "extract_donor_details")
    resp = BamlVlm(cfg, FakeB()).complete_json(request)
    assert resp.data["donor_details"]["title"] == "Mr"
    assert resp.data["donor_details"]["surname"] == "Doe"
    assert resp.data["confidence"] == 0.8  # the section's own, as the other providers give it
    assert resp.model == "anthropic/claude-opus-5-5"
    call = calls[0]
    assert call["system"] == "sys"
    assert "Page 1" in call["context"]
    assert len(call["pages"]) == 1
    assert "client_registry" in call["baml_options"]


def test_baml_adapter_rejects_unknown_requests() -> None:
    pytest.importorskip("baml_py", reason="needs the baml extra")
    from agentic_extractor.vlm.baml_adapter import BamlVlm

    cfg = VlmConfig(provider="baml")
    with pytest.raises(VlmError, match="no BAML function"):
        BamlVlm(cfg, object()).complete_json(REQUEST)


def test_every_extraction_group_has_a_baml_function() -> None:
    pytest.importorskip("baml_py", reason="needs the baml extra")
    from agentic_extractor.forms import load_template
    from agentic_extractor.vlm.baml_adapter import baml_function
    from agentic_extractor.vlm.baml_client import b

    for group in load_template("aj_bell_bare_trust").vlm_groups:
        name = baml_function(f"extract_{group.key}")
        assert name is not None and callable(getattr(b, name)), group.key
    assert baml_function("review") == "ReviewFields"
    assert baml_function("extract_no_such_section") is None


def test_two_forms_naming_different_baml_functions_for_one_request_is_an_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import dataclasses

    from agentic_extractor.forms import contract, form_contract
    from agentic_extractor.vlm.baml_adapter import baml_function

    original = form_contract("aj_bell_bare_trust")
    other = dataclasses.replace(
        original, template_id="other_form", baml_functions={"extract_donor_details": "Other"}
    )
    monkeypatch.setitem(contract.FORMS._items, "other_form", other)
    with pytest.raises(VlmError, match="different BAML functions"):
        baml_function("extract_donor_details")


def test_a_registered_provider_is_used_and_an_unknown_one_refused() -> None:
    from agentic_extractor import vlm

    class Echo(vlm.VlmClient):
        provider, model = "echo", "echo-1"

        def complete_json(self, request: VlmRequest) -> vlm.VlmResponse:
            return vlm.VlmResponse({"echo": request.schema_name}, self.model, {})

    vlm.register_provider("echo", vlm.Provider(lambda cfg: Echo(), lambda cfg: True))
    try:
        with pytest.raises(ValueError, match="already registered"):
            vlm.register_provider("echo", vlm.Provider(lambda cfg: Echo(), lambda cfg: True))
        with pytest.raises(ValueError, match="already registered"):  # a built-in too
            vlm.register_provider("anthropic", vlm.Provider(lambda cfg: Echo(), lambda cfg: True))
        config = VlmConfig(provider="echo", cache_dir=None)
        assert vlm.credentials_available(config)
        assert vlm.create_vlm_client(config).complete_json(REQUEST).data == {
            "echo": REQUEST.schema_name
        }
    finally:
        vlm.PROVIDERS._items.pop("echo")
    from agentic_extractor.config import Settings
    from agentic_extractor.errors import ConfigError
    from agentic_extractor.registries import check_settings

    with pytest.raises(ConfigError, match="unknown provider 'echo'"):
        check_settings(Settings(vlm=VlmConfig(provider="echo")))


def test_the_adapter_without_any_credentials_is_a_setup_mistake(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """No key and no `ant auth login` profile: refused when the client is built, before the
    SDK would fail at the first request with an untyped error."""
    from agentic_extractor.errors import VlmConfigError

    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    with pytest.raises(VlmConfigError, match="no credentials"):
        AnthropicVlm(VlmConfig())
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    assert AnthropicVlm(VlmConfig()).model == "claude-opus-5-5"  # built; nothing sent yet


@pytest.mark.parametrize(
    ("status", "fatal"),
    [
        (401, True),
        (403, True),
        (404, True),
        (400, False),
        (413, False),
        (422, False),
        (429, False),
        (500, False),
    ],
)
def test_only_a_setup_mistake_stops_the_run(status: int, fatal: bool) -> None:
    """401/403/404 fail every request alike; a 400/413/422 is about one request (too many
    images, a refused schema), so its fields get VLM_REVIEW_FAILED and the run goes on."""
    from agentic_extractor.errors import VlmConfigError
    from agentic_extractor.vlm.base import provider_error

    class Refused(Exception):
        status_code = status

    error = provider_error(Refused("no"), "Anthropic API")
    assert isinstance(error, VlmConfigError) is fatal
    assert isinstance(error, VlmError) is not fatal


def test_a_lazy_client_builds_the_registered_provider_once_on_first_use(tmp_path: Path) -> None:
    """The production path: LazyVlm -> create_vlm_client -> the provider's build, wrapped in
    the response cache and tracing; nothing is built until the first request."""
    from agentic_extractor import vlm

    built: list[VlmConfig] = []

    class Stub(vlm.VlmClient):
        provider, model = "stub", "stub-1"
        calls = 0

        def cache_identity(self) -> tuple[Any, ...]:
            return ("stub",)

        def complete_json(self, request: VlmRequest) -> vlm.VlmResponse:
            Stub.calls += 1
            return vlm.VlmResponse({"a": "x"}, self.model, {"input_tokens": 1})

    def build(config: VlmConfig) -> vlm.VlmClient:
        built.append(config)
        return Stub()

    vlm.register_provider("stub", vlm.Provider(build, lambda cfg: True))
    try:
        config = VlmConfig(provider="stub", model="stub-1", cache_dir=str(tmp_path / "cache"))
        lazy = vlm.LazyVlm(lambda: vlm.create_vlm_client(config), "stub", "stub-1")
        assert built == []  # constructing it builds nothing
        first = lazy.complete_json(REQUEST)
        again = lazy.complete_json(REQUEST)  # the same request: answered from the cache
        assert first.data == again.data == {"a": "x"}
        assert len(built) == 1 and Stub.calls == 1 and again.cached
        assert list((tmp_path / "cache").rglob("*.json"))
    finally:
        vlm.PROVIDERS._items.pop("stub")


def test_litellm_is_imported_without_loading_a_dotenv(monkeypatch: pytest.MonkeyPatch) -> None:
    """LiteLLM's default mode loads the current folder's .env on import (API keys and all)."""
    pytest.importorskip("litellm", reason="needs the litellm extra")
    from agentic_extractor.vlm.litellm_client import import_litellm

    monkeypatch.delenv("LITELLM_MODE", raising=False)
    import_litellm()
    assert os.environ["LITELLM_MODE"] == "PRODUCTION"
    monkeypatch.setenv("LITELLM_MODE", "DEV")  # a choice made outside is kept
    import_litellm()
    assert os.environ["LITELLM_MODE"] == "DEV"


def test_litellm_readiness_is_known_without_importing_litellm(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The web app asks on every /api/meta; importing LiteLLM takes seconds."""
    import sys

    from agentic_extractor import vlm

    monkeypatch.setitem(sys.modules, "litellm", None)  # importing it now would fail
    for var in ("OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    openai = VlmConfig(provider="litellm", model="gpt-4.1")
    gemini = VlmConfig(provider="litellm", model="gemini/gemini-2.5-pro")
    assert not vlm.credentials_available(openai) and not vlm.credentials_available(gemini)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setenv("GOOGLE_API_KEY", "g-test")
    assert vlm.credentials_available(openai) and vlm.credentials_available(gemini)


def test_pipelines_with_the_same_model_settings_share_one_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The server runs a pipeline per job: they share one SDK client (one connection pool),
    a new key gets a new one, and the oldest past the limit is dropped but never closed: a
    pipeline still using it goes on working."""
    from agentic_extractor import vlm as vlm_module
    from agentic_extractor.config import VlmConfig
    from agentic_extractor.vlm import LazyVlm, VlmResponse, shared_vlm_client

    built: list[Any] = []

    class Counting:
        provider, model = "counting", "m"

        def __init__(self, config: VlmConfig) -> None:
            built.append(self)

        def complete_json(self, request: Any) -> VlmResponse:
            return VlmResponse(data={"answered_by": built.index(self)}, model="m")

    monkeypatch.setattr(vlm_module, "_SHARED", type(vlm_module._SHARED)())
    monkeypatch.setattr(vlm_module, "SHARED_CLIENTS", 2)
    monkeypatch.setattr(
        vlm_module, "create_vlm_client", lambda c, capture_content=False: Counting(c)
    )
    monkeypatch.setenv("ANTHROPIC_API_KEY", "key-one")
    config = VlmConfig(provider="anthropic", model="claude-haiku-5-5")
    in_use = LazyVlm(lambda: shared_vlm_client(config), "counting", "m")  # a running eval
    assert in_use.complete_json(None).data == {"answered_by": 0}  # type: ignore[arg-type]
    first = shared_vlm_client(config)
    assert first is built[0] and len(built) == 1
    monkeypatch.setenv("ANTHROPIC_API_KEY", "key-two")  # changed on the Settings page
    assert shared_vlm_client(config) is not first and len(built) == 2
    shared_vlm_client(config.model_copy(update={"model": "claude-opus-5-5"}))
    assert first not in vlm_module._SHARED.values()  # the oldest of three, past a limit of two
    assert in_use.complete_json(None).data == {"answered_by": 0}  # type: ignore[arg-type]
