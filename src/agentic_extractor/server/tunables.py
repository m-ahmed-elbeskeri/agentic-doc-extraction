"""The settings the web app offers as controls. Anything else goes through a profile."""

from __future__ import annotations

from typing import Any

from agentic_extractor.config import EFFORTS, Settings
from agentic_extractor.errors import ConfigError
from agentic_extractor.vlm import providers

# ``model_only``: the control matters only when a model is called, so the pipeline picker hides
# it for offline profiles.
TUNABLES: list[dict[str, Any]] = [
    {"key": "vlm.model", "label": "Model", "type": "text", "group": "Model", "model_only": True},
    {
        "key": "vlm.provider",
        "label": "Provider",
        "type": "select",
        "options": [],  # the providers registered when asked (tunables())
        "group": "Model",
        "model_only": True,
    },
    {
        "key": "vlm.effort",
        "label": "Effort",
        "type": "select",
        "options": list(EFFORTS),
        "group": "Model",
        "help": "Claude only: how much the model reasons before answering.",
        "model_only": True,
    },
    {
        "key": "pipeline.review_confidence_threshold",
        "label": "Review below confidence",
        "type": "number",
        "min": 0,
        "max": 1,
        "step": 0.05,
        "group": "Pipeline",
        "help": "Hybrid: fields under this confidence get a second look from the model.",
        "model_only": True,
    },
    {
        "key": "pipeline.max_review_rounds",
        "label": "Review rounds",
        "type": "number",
        "min": 0,
        "max": 5,
        "step": 1,
        "group": "Pipeline",
        "model_only": True,
    },
    {
        "key": "ocr.dpi",
        "label": "OCR resolution (dpi)",
        "type": "number",
        "min": 100,
        "max": 400,
        "step": 50,
        "group": "OCR",
    },
    {
        "key": "ocr.cross_check",
        "label": "Cross-check: a second OCR read",
        "type": "bool",
        "group": "OCR",
        "help": "Re-read each handwritten answer from its own crop; where the two reads "
        "disagree, the field is flagged (no silent errors on the golden set, about 45s slower).",
    },
    {
        "key": "tracing",
        "label": "Send traces to",
        "type": "select",
        "options": [],  # filled per request from configs/tracing-*.yaml
        "group": "Tracing",
        "help": "Export OpenTelemetry spans for this run (destinations: configs/tracing-*.yaml).",
    },
]
TRACING = "tracing"  # not a setting: names the tracing-*.yaml profile whose section to use
SETTING_KEYS = {t["key"] for t in TUNABLES} - {TRACING}


def tunables() -> list[dict[str, Any]]:
    """The controls, with the model providers registered now: a plug-in registers its
    provider after this module is imported, and asking for the list loads none at import."""
    return [{**t, "options": providers()} if t["key"] == "vlm.provider" else t for t in TUNABLES]


def check_tunable(key: str, value: Any) -> None:
    """400 unless ``value`` is one the control for ``key`` offers: a number within its
    min/max, an option it lists, a boolean. The limits are the server's, not only the UI's
    (a 600-dpi request would hold every page at 600 dpi)."""
    spec = next(t for t in tunables() if t["key"] == key)
    kind = spec["type"]
    if kind == "number":
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise ConfigError(f"{key} must be a number")
        if not spec["min"] <= value <= spec["max"]:
            raise ConfigError(f"{key} must be between {spec['min']} and {spec['max']}")
    elif kind == "select" and spec["options"] and value not in spec["options"]:
        raise ConfigError(f"{key} must be one of {', '.join(map(str, spec['options']))}")
    elif kind == "bool" and not isinstance(value, bool):
        raise ConfigError(f"{key} must be true or false")
    elif kind == "text" and not isinstance(value, str):
        raise ConfigError(f"{key} must be text")


def nest_tunables(dotted: dict[str, Any]) -> dict[str, Any]:
    """``{"ocr.dpi": 150}`` -> ``{"ocr": {"dpi": 150}}``; 400 for a key the app may not set, or
    a value its control does not offer (:func:`check_tunable`)."""
    out: dict[str, Any] = {}
    for key, value in dotted.items():
        if key not in SETTING_KEYS:
            raise ConfigError(f"{key!r} cannot be set from the app")
        check_tunable(key, value)
        node = out
        *parents, leaf = key.split(".")
        for part in parents:
            node = node.setdefault(part, {})
        node[leaf] = value
    return out


def setting_value(settings: Settings, dotted: str) -> Any:
    """The value of ``dotted`` (e.g. ``ocr.dpi``) in ``settings``."""
    node: Any = settings
    for part in dotted.split("."):
        node = getattr(node, part)
    return node
