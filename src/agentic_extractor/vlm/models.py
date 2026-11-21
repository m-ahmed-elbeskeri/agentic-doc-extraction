"""What each Claude model accepts, for the Anthropic adapter: request options differ by model.

From the Claude API reference (model migration guide and error codes), November 2026:

* **Server-side refusal fallback** (``fallbacks="default"`` with the
  ``server-side-fallback-2026-07-01`` beta): Claude Fable 5 / 5.1 / 5.2, Claude Opus 5.5,
  Claude Opus 5 and Claude Sonnet 5.5 (which retries only ``cyber`` and ``frontier_llm``
  declines). Claude Haiku 5.5 has none: a ``fallbacks`` list is a 400, and ``"default"`` leaves
  a decline declined.
* **Thinking.** Every model here runs adaptive thinking when ``thinking`` is left out, and
  accepts ``{"type": "adaptive"}``, the only value ``vlm.thinking`` can send, so no model is
  sent a thinking value it refuses. (``disabled`` is a 400 on Opus 5.5, Sonnet 5.5 and Fable.)
* **Default effort** (``vlm.effort: null``): ``medium`` on Claude Opus 5.5 and Claude Haiku 5.5,
  ``high`` elsewhere.

A model not listed gets the conservative request: no fallbacks, and only what the profile asks
for. Add a model here when a profile starts using it; the per-model request-shape tests are in
``tests/unit/test_vlm.py``.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class ModelOptions:
    """What one model accepts beyond the request every model takes."""

    server_fallbacks: bool = False  # fallbacks="default" retries a declined request


MODELS: dict[str, ModelOptions] = {
    "claude-fable-5-2": ModelOptions(server_fallbacks=True),
    "claude-fable-5-1": ModelOptions(server_fallbacks=True),
    "claude-fable-5": ModelOptions(server_fallbacks=True),
    "claude-opus-5-5": ModelOptions(server_fallbacks=True),
    "claude-opus-5": ModelOptions(server_fallbacks=True),
    "claude-sonnet-5-5": ModelOptions(server_fallbacks=True),
    "claude-haiku-5-5": ModelOptions(),  # no server-side fallback
}
UNKNOWN = ModelOptions()


def options_for(model: str) -> ModelOptions:
    """What ``model`` accepts (a provider prefix is ignored); the conservative choice if unknown."""
    return MODELS.get(model.rsplit("/", 1)[-1], UNKNOWN)
