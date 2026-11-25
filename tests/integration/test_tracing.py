"""Spans: one trace per run, a span per agent, model calls nested under their agent."""

from __future__ import annotations

import pytest

pytest.importorskip("opentelemetry.sdk", reason="tracing tests need the tracing extra")

from typing import Any

from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from agentic_extractor.config import Settings, TracingConfig
from agentic_extractor.pipeline import ExtractionPipeline
from agentic_extractor.tracing import _expand, _key, register_provider, trace_url
from agentic_extractor.vlm import VlmRequest

_EXPORTER = InMemorySpanExporter()
_TRACED = TracingConfig(enabled=True, endpoint="memory://tests")


@pytest.fixture(scope="module", autouse=True)
def _provider() -> None:
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(_EXPORTER))
    register_provider(_TRACED, provider)


@pytest.fixture(autouse=True)
def _clear() -> None:
    _EXPORTER.clear()


def test_run_is_one_trace_with_agent_and_model_spans(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99
    settings.tracing = _TRACED

    def responder(request: VlmRequest) -> dict[str, Any]:
        return {"reviews": []}

    result = ExtractionPipeline(settings, vlm_client=fake_vlm_factory(responder)).run(small_pdf)
    spans = _EXPORTER.get_finished_spans()
    by_name = {s.name: s for s in spans}

    root = by_name[f"extract {small_pdf.name}"]
    assert root.parent is None
    assert root.attributes is not None and root.attributes["openinference.span.kind"] == "CHAIN"
    assert root.attributes["agx.strategy"] == "hybrid"
    assert len({s.context.trace_id for s in spans}) == 1  # everything in one trace
    assert result.report()["trace"]["id"] == format(root.context.trace_id, "032x")

    for agent in ("ocr", "layout", "rules_extractor", "normalizer", "validation", "synthesizer"):
        span = by_name[f"agent.{agent}"]
        assert span.parent is not None and span.parent.span_id == root.context.span_id

    llm = by_name["vlm.review"]
    reviewer = by_name["agent.vlm_reviewer"]
    assert llm.parent is not None and llm.parent.span_id == reviewer.context.span_id
    assert llm.attributes is not None and llm.attributes["openinference.span.kind"] == "LLM"
    assert "input.value" not in llm.attributes  # values are personal data: off by default


def test_trace_url_and_env_headers(monkeypatch: pytest.MonkeyPatch) -> None:
    cfg = TracingConfig(enabled=True, trace_url="http://ui/traces/{trace_id}?p={project}")
    assert trace_url(cfg, "abc") == "http://ui/traces/abc?p=agentic-extractor"
    assert trace_url(cfg.model_copy(update={"enabled": False}), "abc") is None
    monkeypatch.setenv("SECRET_KEY", "s3cret")
    assert _expand("Basic ${SECRET_KEY}") == "Basic s3cret"


def test_a_key_set_later_gets_its_own_exporter(monkeypatch: pytest.MonkeyPatch) -> None:
    """A run traced before the key was set must not keep exporting without it."""
    cfg = TracingConfig(enabled=True, headers={"Authorization": "Basic ${LATER_KEY}"})
    monkeypatch.delenv("LATER_KEY", raising=False)
    before = _key(cfg)
    monkeypatch.setenv("LATER_KEY", "s3cret")
    assert _key(cfg) != before and "s3cret" not in repr(_key(cfg))


def test_a_run_with_tracing_off_exports_nothing(settings: Settings, small_pdf: Any) -> None:
    """Even after a traced run in the same process (as in a server)."""
    settings.tracing = _TRACED
    ExtractionPipeline(settings).run(small_pdf)
    assert _EXPORTER.get_finished_spans()
    _EXPORTER.clear()
    settings.tracing = TracingConfig(enabled=False)
    result = ExtractionPipeline(settings).run(small_pdf)
    assert _EXPORTER.get_finished_spans() == ()
    assert result.report()["trace"]["id"] is None


def test_an_enabled_destination_builds_an_otlp_provider_once() -> None:
    """The real provider path: an OTLP exporter for the endpoint, headers expanded from the
    environment, one provider per destination (nothing is sent: no span is ended)."""
    from opentelemetry.sdk.trace import TracerProvider

    from agentic_extractor import tracing as tracing_module

    cfg = TracingConfig(
        enabled=True,
        endpoint="http://127.0.0.1:9/v1/traces",
        headers={"authorization": "Bearer ${AGX_TEST_TRACE_KEY}"},
        console=True,
    )
    provider = tracing_module._provider_for(cfg)
    try:
        assert isinstance(provider, TracerProvider)
        assert tracing_module._provider_for(cfg) is provider  # built once per destination
        assert tracing_module._provider_for(TracingConfig(enabled=False)) is None
    finally:
        if provider is not None:
            provider.shutdown()
        tracing_module._providers.pop(tracing_module._key(cfg), None)


class _Provider:
    """A stand-in provider: records its shutdown and each flush's timeout."""

    def __init__(self, name: str, shut: list[str], flushes: list[int]) -> None:
        self.name, self.shut, self.flushes = name, shut, flushes

    def get_tracer(self, *args: Any) -> Any:
        from opentelemetry import trace

        return trace.NoOpTracer()

    def force_flush(self, timeout_millis: int = 30000) -> bool:
        self.flushes.append(timeout_millis)
        return True

    def shutdown(self) -> None:
        self.shut.append(self.name)


def _fake(name: str, shut: list[str], flushes: list[int]) -> Any:
    """A stand-in provider, typed as any provider (it is not an SDK TracerProvider)."""
    return _Provider(name, shut, flushes)


@pytest.fixture
def fresh_providers(monkeypatch: pytest.MonkeyPatch) -> Any:
    from collections import OrderedDict

    from agentic_extractor import tracing as tracing_module

    monkeypatch.setattr(tracing_module, "_providers", OrderedDict())
    monkeypatch.setattr(tracing_module, "_runs_using", {})
    monkeypatch.setattr(tracing_module, "_retired", {})
    return tracing_module


def test_only_the_most_recently_used_destinations_keep_a_provider(fresh_providers: Any) -> None:
    shut: list[str] = []
    configs = [
        TracingConfig(enabled=True, endpoint=f"memory://{i}")
        for i in range(fresh_providers.MAX_PROVIDERS + 1)
    ]
    for cfg in configs[:-1]:
        register_provider(cfg, _fake(cfg.endpoint, shut, []))
    assert fresh_providers._provider_for(configs[0]).name == "memory://0"
    register_provider(configs[-1], _fake(configs[-1].endpoint, shut, []))
    # The first was used again, so the second is the oldest: shut down, its spans flushed.
    assert shut == ["memory://1"]
    assert len(fresh_providers._providers) == fresh_providers.MAX_PROVIDERS


def test_a_provider_a_run_still_traces_to_is_shut_down_only_when_the_run_ends(
    fresh_providers: Any,
) -> None:
    from agentic_extractor.tracing import tracing

    shut: list[str] = []
    flushes: list[int] = []
    running = TracingConfig(enabled=True, endpoint="memory://running", flush_timeout_s=0.5)
    register_provider(running, _fake("running", shut, flushes))
    with tracing(running):
        for i in range(fresh_providers.MAX_PROVIDERS):  # other destinations push it out
            cfg = TracingConfig(enabled=True, endpoint=f"memory://{i}")
            register_provider(cfg, _fake(cfg.endpoint, shut, flushes))
        assert running.endpoint not in {k[0] for k in fresh_providers._providers}
        assert shut == []  # dropped from the cache, still exporting this run's spans
    assert shut == ["running"]
    # The run's end waited for its spans only as long as the profile allows.
    assert flushes == [500]
