"""OpenTelemetry tracing: one trace per extraction, one span per agent and per model call.

Spans go out over OTLP/HTTP, so any OpenTelemetry backend works. Three LLM-aware ones:

* **Arize Phoenix** (open source, one container): the default endpoint,
  ``http://localhost:6006/v1/traces``. ``docker compose --profile tracing up`` starts it.
* **Langfuse** (open source, self-hosted or cloud): ``<host>/api/public/otel/v1/traces``
  with a Basic auth header.
* **LangSmith**: ``https://api.smith.langchain.com/otel/v1/traces`` with ``x-api-key``.

Spans carry both the OpenInference attributes Phoenix renders (``openinference.span.kind``)
and the OpenTelemetry GenAI conventions (``gen_ai.*``) Langfuse and LangSmith read. The
Anthropic SDK emits its own ``anthropic.messages.create`` span, which nests under ours.

Extracted values are personal data (names, NI numbers, bank details), so spans hold counts,
paths, timings and token usage, but not field values, unless ``tracing.capture_content`` is on.

Only ``opentelemetry-api`` is a hard dependency. Without the SDK (the ``tracing`` extra) or
with tracing disabled, every span is a no-op.
"""

from __future__ import annotations

import logging
import os
import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any, TypeVar

from opentelemetry import context as otel_context
from opentelemetry import trace
from opentelemetry.trace import Span, Status, StatusCode

if TYPE_CHECKING:
    from agentic_extractor.config import TracingConfig

log = logging.getLogger(__name__)
T = TypeVar("T")

_registered: dict[str, tuple[Any, ...]] = {}  # the config the global provider was built from
_ENV_REF = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")


def _expand(value: str) -> str:
    """``${VAR}`` in a header value is read from the environment (keeps keys out of YAML)."""
    return _ENV_REF.sub(lambda m: os.environ.get(m.group(1), ""), value)


def configure_tracing(cfg: TracingConfig) -> bool:
    """Register a global tracer provider once. Returns True when spans are exported."""
    if not cfg.enabled:
        return False
    key = (cfg.endpoint, cfg.project, tuple(sorted(cfg.headers.items())), cfg.console)
    if "key" in _registered:
        if _registered["key"] != key:
            log.warning("tracing already configured; ignoring a different tracing config")
        return True
    try:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import (
            BatchSpanProcessor,
            ConsoleSpanExporter,
            SimpleSpanProcessor,
        )
    except ImportError:
        log.warning("tracing.enabled is set but the SDK is missing: pip install '.[tracing]'")
        return False

    resource = Resource.create(
        {
            "service.name": cfg.service_name,
            "openinference.project.name": cfg.project,  # Phoenix project
        }
    )
    provider = TracerProvider(resource=resource)
    headers = {"x-project-name": cfg.project} | {k: _expand(v) for k, v in cfg.headers.items()}
    provider.add_span_processor(
        BatchSpanProcessor(OTLPSpanExporter(endpoint=cfg.endpoint, headers=headers))
    )
    if cfg.console:
        provider.add_span_processor(SimpleSpanProcessor(ConsoleSpanExporter()))
    trace.set_tracer_provider(provider)
    _registered["key"] = key
    log.info("tracing to %s (project %s)", cfg.endpoint, cfg.project)
    return True


def flush() -> None:
    provider = trace.get_tracer_provider()
    force_flush = getattr(provider, "force_flush", None)
    if callable(force_flush):
        force_flush()


def tracer() -> trace.Tracer:
    from agentic_extractor import __version__

    return trace.get_tracer("agentic_extractor", __version__)


@contextmanager
def span(name: str, kind: str, **attributes: Any) -> Iterator[Span]:
    """A span with an OpenInference kind (CHAIN, AGENT, LLM, EVALUATOR)."""
    attrs = {"openinference.span.kind": kind}
    attrs.update({k: v for k, v in attributes.items() if v is not None})
    with tracer().start_as_current_span(name, attributes=attrs) as current:
        try:
            yield current
        except Exception as exc:
            current.record_exception(exc)
            current.set_status(Status(StatusCode.ERROR, str(exc)))
            raise


def trace_id_of(current: Span) -> str | None:
    ctx = current.get_span_context()
    return format(ctx.trace_id, "032x") if ctx.is_valid else None


def trace_url(cfg: TracingConfig, trace_id: str | None) -> str | None:
    if not (cfg.enabled and trace_id and cfg.trace_url):
        return None
    return cfg.trace_url.format(trace_id=trace_id, project=cfg.project)


def in_current_context(fn: Callable[..., T]) -> Callable[..., T]:
    """Carry the active span into a worker thread, so parallel calls nest correctly."""
    ctx = otel_context.get_current()

    def run(*args: Any, **kwargs: Any) -> T:
        token = otel_context.attach(ctx)
        try:
            return fn(*args, **kwargs)
        finally:
            otel_context.detach(token)

    return run
