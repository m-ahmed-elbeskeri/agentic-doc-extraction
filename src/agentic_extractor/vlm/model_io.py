"""What every agent that asks a model shares: its prompts, a field's format, and accounting
for the requests it makes (tokens, and the prices of the model it asked)."""

from __future__ import annotations

from functools import cache
from importlib import resources

from agentic_extractor.core.records import Kind
from agentic_extractor.core.schema import type_at
from agentic_extractor.core.shapes import ModelUsage
from agentic_extractor.core.state import DocumentState
from agentic_extractor.vlm.base import VlmResponse
from agentic_extractor.vlm.prices import Prices, prices_for

__all__ = ["Prices", "kind_for", "prompt", "record_usage"]


@cache
def prompt(name: str) -> str:
    return (
        resources.files("agentic_extractor.resources.prompts")
        .joinpath(f"{name}.md")
        .read_text(encoding="utf-8")
    )


def kind_for(path: str, state: DocumentState) -> Kind:
    """A field's normaliser: the template's, else from the form's output schema."""
    for spec in state.template.fields:
        if path in spec.path:
            return spec.normalize
    return "bool" if type_at(path, state.form.schema) == "boolean" else "text"


def answered_by_another(asked: str, answered: str) -> bool:
    """Whether a response came from another model than the one asked, one with list prices
    of its own (the provider's server-side refusal fallback answered). A provider prefix or a
    suffix the API adds (``handoff:``, a dated id) is the same model, and so is a name the
    price table does not know (a deployment's own name): it is priced as the model asked."""
    name = asked.rsplit("/", 1)[-1]
    if not (name and answered) or name in answered:
        return False
    return prices_for(answered).input_per_mtok is not None


def record_usage(state: DocumentState, agent: str, response: VlmResponse, prices: Prices) -> None:
    """Count one response against ``agent``, at the prices of the model it asked; a response
    another model gave (a refusal fallback) is counted on its own, ``"<agent> (<model>)"``, at
    that model's listed prices."""
    if answered_by_another(prices.model, response.model):
        agent = f"{agent} ({response.model})"
        prices = prices_for(response.model)
    usage = state.usage.setdefault(
        agent,
        ModelUsage(
            requests=0,
            cached=0,
            input_tokens=0,
            output_tokens=0,
            billed_input_tokens=0,
            billed_output_tokens=0,
            model=response.model,
            price_input_per_mtok=prices.input_per_mtok,
            price_output_per_mtok=prices.output_per_mtok,
        ),
    )
    tokens_in = response.usage.get("input_tokens", 0)
    tokens_out = response.usage.get("output_tokens", 0)
    usage["requests"] += 1
    usage["cached"] += int(response.cached)
    usage["input_tokens"] += tokens_in
    usage["output_tokens"] += tokens_out
    if not response.cached:  # a cache hit costs nothing
        usage["billed_input_tokens"] += tokens_in
        usage["billed_output_tokens"] += tokens_out
    if response.usage.get("estimated"):  # counted by the hand-off provider, not the API
        usage["estimated"] = 1
