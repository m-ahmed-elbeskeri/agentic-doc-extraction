"""OpenTelemetry tracing: one trace per extraction, one span per agent and per model call.

Spans go out over OTLP/HTTP, so any OpenTelemetry backend works. Three LLM-aware ones:

* **Arize Phoenix** (open source, one container): the default endpoint,
  ``http://localhost:6006/v1/traces``. ``docker compose --profile tracing up`` starts it.
* **Langfuse** (open source, self-hosted or cloud): ``<host>/api/public/otel/v1/traces``
  with a Basic auth header.
* **LangSmith**: ``https://api.smith.langchain.com/otel/v1/traces`` with ``x-api-key``.

Spans carry both the OpenInference attributes Phoenix renders (``openinference.span.kind``)
and the OpenTelemetry GenAI conventions (``gen_ai.*``) Langfuse and LangSmith read.

Tracing is per run: :func:`tracing` wraps a run and every :func:`span` inside it goes to that
run's destination, so one server can serve runs traced to different places, or not at all.

Extracted values are personal data (names, NI numbers, bank details), so spans hold counts,
paths, timings and token usage, but not field values, unless ``tracing.capture_content`` is on.

Only ``opentelemetry-api`` is a hard dependency. Without the SDK (the ``tracing`` extra) or
with tracing disabled, every span is a no-op.
"""

from __future__ import annotations

import contextvars
import hashlib
import logging
import os
import re
import threading
from collections import OrderedDict
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any, TypeVar

from opentelemetry import trace
from opentelemetry.trace import Span

if TYPE_CHECKING:
    from opentelemetry.sdk.trace import TracerProvider

    from agentic_extractor.config import TracingConfig

log = logging.getLogger(__name__)
T = TypeVar("T")

_ENV_REF = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")
_NO_OP = trace.NoOpTracer()

# One provider per tracing destination, so runs with different tracing settings in one server
# process each export where they asked to (and a run with tracing off exports nothing). The
# global OpenTelemetry provider is never set. The MAX_PROVIDERS most recently used are kept,
# so a server whose tracing key or destination keeps changing does not keep an exporter thread
# for each: the oldest is shut down (its spans flushed) when another is needed, or, if a run is
# still tracing to it, when the last such run ends.
MAX_PROVIDERS = 8
_providers: OrderedDict[tuple[Any, ...], TracerProvider] = OrderedDict()
_providers_lock = threading.RLock()
_runs_using: dict[int, int] = {}  # id(provider) -> runs tracing to it now
_retired: dict[int, TracerProvider] = {}  # dropped while in use: shut down when its runs end
# The tracer of the run in progress on this thread (or the worker threads it starts).
_active: contextvars.ContextVar[trace.Tracer] = contextvars.ContextVar("agx_tracer", default=_NO_OP)


def _expand(value: str) -> str:
    """``${VAR}`` in a header value is read from the environment (keeps keys out of YAML)."""
    return _ENV_REF.sub(lambda m: os.environ.get(m.group(1), ""), value)


def _key(cfg: TracingConfig) -> tuple[Any, ...]:
    """A destination, with its headers as they are sent: a key set after a traced run (from
    the Settings page) gets a provider of its own instead of the one built without it. The
    expanded values are hashed, so no secret is kept in the key."""
    sent = sorted((k, _expand(v)) for k, v in cfg.headers.items())
    return (
        cfg.endpoint,
        cfg.project,
        cfg.service_name,
        hashlib.sha256(repr(sent).encode()).hexdigest(),
        cfg.console,
    )


def register_provider(cfg: TracingConfig, provider: TracerProvider) -> None:
    """Use ``provider`` for runs with this tracing config (tests use an in-memory exporter)."""
    with _providers_lock:
        _keep(_key(cfg), provider)


def _keep(key: tuple[Any, ...], provider: TracerProvider) -> None:
    """Keep ``provider`` for ``key`` (under the lock), shutting down the least recently used
    beyond MAX_PROVIDERS."""
    _providers[key] = provider
    _providers.move_to_end(key)
    while len(_providers) > MAX_PROVIDERS:
        _, oldest = _providers.popitem(last=False)
        if _runs_using.get(id(oldest)):
            _retired[id(oldest)] = oldest
        else:
            oldest.shutdown()


def _lease(cfg: TracingConfig) -> TracerProvider | None:
    """The provider for ``cfg``, counted as in use until :func:`_release`."""
    with _providers_lock:
        provider = _provider_for(cfg)
        if provider is not None:
            _runs_using[id(provider)] = _runs_using.get(id(provider), 0) + 1
        return provider


def _release(provider: TracerProvider) -> None:
    with _providers_lock:
        left = _runs_using.get(id(provider), 1) - 1
        if left > 0:
            _runs_using[id(provider)] = left
            return
        _runs_using.pop(id(provider), None)
        retired = _retired.pop(id(provider), None)
    if retired is not None:
        retired.shutdown()


def _provider_for(cfg: TracingConfig) -> TracerProvider | None:
    """The provider for this destination, built on first use; None when tracing is off."""
    if not cfg.enabled:
        return None
    with _providers_lock:
        if (cached := _providers.get(_key(cfg))) is not None:
            _providers.move_to_end(_key(cfg))
            return cached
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
            return None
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
        _keep(_key(cfg), provider)
        log.info("tracing to %s (project %s)", cfg.endpoint, cfg.project)
        return provider


@contextmanager
def tracing(cfg: TracingConfig) -> Iterator[None]:
    """Send the spans made inside this block where ``cfg`` says, flushing them at the end.

    With tracing off (or the SDK missing) every span inside is a no-op.
    """
    from agentic_extractor._version import __version__

    provider = _lease(cfg)
    current = provider.get_tracer("agentic_extractor", __version__) if provider else _NO_OP
    token = _active.set(current)
    try:
        yield
    finally:
        _active.reset(token)
        if provider is not None:
            # Bounded: a collector that is down must not hold the run up (the SDK waits 30 s).
            # Spans not sent by then stay queued for the batch processor's next export.
            provider.force_flush(timeout_millis=int(cfg.flush_timeout_s * 1000))
            _release(provider)


@contextmanager
def span(name: str, kind: str, **attributes: Any) -> Iterator[Span]:
    """A span with an OpenInference kind (CHAIN, AGENT, LLM, EVALUATOR)."""
    attrs = {"openinference.span.kind": kind}
    attrs.update({k: v for k, v in attributes.items() if v is not None})
    # An exception inside is recorded on the span, which is marked as an error, by the SDK.
    with _active.get().start_as_current_span(name, attributes=attrs) as current:
        yield current


def trace_id_of(current: Span) -> str | None:
    ctx = current.get_span_context()
    return format(ctx.trace_id, "032x") if ctx.is_valid else None


def trace_url(cfg: TracingConfig, trace_id: str | None) -> str | None:
    if not (cfg.enabled and trace_id and cfg.trace_url):
        return None
    return cfg.trace_url.format(trace_id=trace_id, project=cfg.project)


def in_current_context(fn: Callable[..., T]) -> Callable[..., T]:
    """Carry the run's tracer and active span into a worker thread, so parallel calls nest
    correctly (both live in context variables, which a thread pool does not copy)."""
    ctx = contextvars.copy_context()

    def run(*args: Any, **kwargs: Any) -> T:
        return ctx.copy().run(fn, *args, **kwargs)  # one copy per call: calls run in parallel

    return run
