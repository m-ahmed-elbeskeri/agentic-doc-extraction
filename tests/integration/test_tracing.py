"""Spans: one trace per run, a span per agent, model calls nested under their agent."""

from __future__ import annotations

from typing import Any

import pytest
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from agentic_extractor.config import Settings, TracingConfig
from agentic_extractor.pipeline import ExtractionPipeline
from agentic_extractor.tracing import _expand, trace_url
from agentic_extractor.vlm import VlmRequest

_EXPORTER = InMemorySpanExporter()


@pytest.fixture(scope="module", autouse=True)
def _provider() -> None:
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(_EXPORTER))
    trace.set_tracer_provider(provider)  # once per process; later calls are ignored


@pytest.fixture(autouse=True)
def _clear() -> None:
    _EXPORTER.clear()


def test_run_is_one_trace_with_agent_and_model_spans(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99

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
