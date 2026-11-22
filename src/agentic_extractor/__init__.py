"""Agentic document extraction: scanned PDF forms -> schema-valid JSON via cooperating agents."""

from agentic_extractor._version import __version__
from agentic_extractor.config import Settings
from agentic_extractor.loading import load_settings
from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult

__all__ = ["ExtractionPipeline", "ExtractionResult", "Settings", "__version__", "load_settings"]
