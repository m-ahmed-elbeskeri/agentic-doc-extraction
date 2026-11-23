"""The errors that are the user's to fix, not bugs: reported in one line, never as a crash.

A file, profile, dataset or template that does not load, a setting refused, a model's key
refused, a form not installed. The CLI exits 2; the API answers 422 for a refused setting and
400 for the rest. Anything else is a bug and keeps its traceback (or its 500).
"""

from __future__ import annotations

from agentic_extractor.forms import UnknownForm
from agentic_extractor.loading import ConfigError, SettingsRefused
from agentic_extractor.vlm.base import VlmConfigError

USER_MISTAKES: tuple[type[Exception], ...] = (ConfigError, VlmConfigError, UnknownForm)


def one_line(exc: Exception) -> str:
    """What went wrong, in one line."""
    return str(exc).splitlines()[0] if str(exc) else type(exc).__name__


def http_status(exc: Exception) -> int:
    """The API's answer to a user mistake: 422 for a refused setting, else 400."""
    return 422 if isinstance(exc, SettingsRefused) else 400
