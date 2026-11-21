"""The errors that are the user's to fix, not bugs: reported in one line, never as a crash.

A missing file, a setting the settings model refuses, a profile that is not a mapping, a model
the provider refuses (a bad key, no access), a template whose form is not installed. The CLI
exits 2 on any of them; the API answers 422 for a refused setting and 400 for the others.
Anything else is a bug and keeps its traceback (or its 500).
"""

from __future__ import annotations

from pydantic import ValidationError

from agentic_extractor.config import ConfigError
from agentic_extractor.forms import UnknownForm
from agentic_extractor.vlm.base import VlmConfigError

USER_MISTAKES: tuple[type[Exception], ...] = (
    FileNotFoundError,
    ValidationError,
    ConfigError,
    VlmConfigError,
    UnknownForm,
)


def one_line(exc: Exception) -> str:
    """What went wrong, in one line."""
    if isinstance(exc, FileNotFoundError):
        return f"file not found: {exc.filename or exc}"
    if isinstance(exc, ValidationError):
        first = exc.errors(include_input=False, include_url=False)[0]  # no values echoed
        where = ".".join(str(part) for part in first["loc"])
        return f"{where}: {first['msg']} ({exc.error_count()} problem(s) in the settings)"
    return str(exc).splitlines()[0] if str(exc) else type(exc).__name__


def http_status(exc: Exception) -> int:
    """The API's answer to a user mistake: 422 for a refused setting, else 400."""
    return 422 if isinstance(exc, ValidationError) else 400
