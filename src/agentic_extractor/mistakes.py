"""The errors that are the user's to fix, not bugs: reported in one line, never as a crash.

A profile, dataset or template that does not load, a file the user named that is not there
(``MissingFile``), a setting the settings model refuses (each a ``ConfigError``, raised where
the file is read and naming it), a model the provider refuses (a bad key, no access), a
template whose form is not installed. The CLI exits 2 on any of them; the API answers 422 for
a refused setting and 400 for the others. Anything else is a bug and keeps its traceback (or
its 500), a bare pydantic ``ValidationError`` or ``FileNotFoundError`` raised inside the code
included: only the loaders turn those into user mistakes.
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
