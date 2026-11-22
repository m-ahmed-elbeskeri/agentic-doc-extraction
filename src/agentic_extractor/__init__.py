"""Agentic document extraction: scanned PDF forms -> schema-valid JSON via cooperating agents.

The names below are imported on first use, so ``import agentic_extractor.config`` (and the
CLI's lazy imports) do not load the pipeline, NumPy and PyMuPDF.
"""

from __future__ import annotations

import importlib
from typing import TYPE_CHECKING, Any

from agentic_extractor._version import __version__

if TYPE_CHECKING:
    from agentic_extractor.config import Settings
    from agentic_extractor.loading import load_settings
    from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult

_LAZY = {
    "Settings": "agentic_extractor.config",
    "load_settings": "agentic_extractor.loading",
    "ExtractionPipeline": "agentic_extractor.pipeline",
    "ExtractionResult": "agentic_extractor.pipeline",
}

__all__ = ["ExtractionPipeline", "ExtractionResult", "Settings", "__version__", "load_settings"]


def __getattr__(name: str) -> Any:
    if name in _LAZY:
        return getattr(importlib.import_module(_LAZY[name]), name)
    raise AttributeError(f"module 'agentic_extractor' has no attribute {name!r}")
