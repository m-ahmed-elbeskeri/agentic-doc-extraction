"""The package's errors, in one place at the bottom of the layers, and which are the user's.

A user's mistake (a file, profile, dataset or template that does not load, a setting refused,
a model's key refused, a form not installed) is reported in one line: the CLI exits 2, the API
answers 400 (422 for a refused setting). The server's own lookups raise :class:`NotFound`,
:class:`Gone` and :class:`Conflict`, which the app answers 404, 410 and 409. Anything else is a
bug and keeps its traceback (or its 500).
"""

from __future__ import annotations


class ConfigError(ValueError):
    """A mistake in what the user gave (a malformed --set, a profile, dataset or template file
    that does not load): theirs to fix. Each loader turns its own failures into one, naming
    the file."""


class SettingsRefused(ConfigError):
    """Values the settings model refuses (the API answers 422)."""


class MissingFile(ConfigError, FileNotFoundError):
    """A file the user named that is not there."""


class NotAPdf(ConfigError):
    """A file the user named to extract that is not a PDF (no ``%PDF-`` in its first 1 KB)."""


class UnreadablePdf(ConfigError):
    """A PDF that cannot be read: damaged, or encrypted (a user's file, not a bug)."""


class VlmConfigError(ValueError):
    """The provider refuses every request: bad credentials, no access to the model, an unknown
    model. Not a model failure, so it stops the run with a clear message instead of leaving
    every field flagged as if the model were down."""


class UnknownForm(KeyError):
    """No contract is registered for a template id: the user's to fix (a template YAML whose
    form is not installed)."""

    def __str__(self) -> str:  # KeyError would quote the whole message
        return str(self.args[0])


USER_MISTAKES: tuple[type[Exception], ...] = (ConfigError, VlmConfigError, UnknownForm)


class NotFound(LookupError):
    """Something the request names is not there (a run, a document, a case, a profile): 404."""


class Gone(LookupError):
    """Something that was there is no longer kept (an upload past its days): 410."""


class Conflict(ValueError):
    """The request clashes with what is there (a name taken, a run already finished): 409."""


class Busy(RuntimeError):
    """The server cannot take this now (every page-render slot is taken): 503, and when to
    try again."""

    def __init__(self, message: str, *, retry_after_s: int = 5) -> None:
        super().__init__(message)
        self.retry_after_s = retry_after_s


SERVER_ERRORS: tuple[type[Exception], ...] = (NotFound, Gone, Conflict, Busy)


def one_line(exc: BaseException) -> str:
    """What went wrong, in one line."""
    return str(exc).splitlines()[0] if str(exc) else type(exc).__name__


def http_status(exc: BaseException) -> int:
    """The API's answer to an error of this module: 422 for a refused setting, 404, 410 or
    409 for the server's lookups, else 400."""
    if isinstance(exc, SettingsRefused):
        return 422
    if isinstance(exc, NotFound):
        return 404
    if isinstance(exc, Gone):
        return 410
    if isinstance(exc, Conflict):
        return 409
    if isinstance(exc, Busy):
        return 503
    return 400
