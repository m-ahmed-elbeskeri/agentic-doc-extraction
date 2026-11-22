"""Settings checked against the registries: the names a profile gives must be registered.

``config`` cannot know the providers, OCR engines or forms (they import it), so it loads and
types the settings only. :func:`check_settings` runs once they are loaded, wherever a run is
set up (the pipeline, the CLI, the server): an unknown ``vlm.provider`` or ``ocr.engine``, or
a ``validation`` key no form has, is a :class:`ConfigError`. It also fills in each form's
settings with its defaults, so a report shows every setting the rules used.
"""

from __future__ import annotations

from agentic_extractor.config import Settings, ValidationConfig
from agentic_extractor.forms.contract import validation_settings
from agentic_extractor.loading import ConfigError
from agentic_extractor.ocr_engines import engines
from agentic_extractor.vlm import providers


def check_settings(given: Settings) -> Settings:
    """A checked and completed copy of ``given`` (which is left as it is); :class:`ConfigError`
    if a name is not registered."""
    settings = given.model_copy(deep=True)
    if settings.vlm.provider not in providers():
        raise ConfigError(
            f"vlm.provider: unknown provider {settings.vlm.provider!r}; registered: {providers()}"
        )
    if settings.ocr.engine not in engines():
        raise ConfigError(
            f"ocr.engine: unknown OCR engine {settings.ocr.engine!r}; registered: {engines()}"
        )
    try:
        filled = validation_settings(settings.validation.model_extra or {})
    except ValueError as exc:  # pydantic's ValidationError included: a bad value for a setting
        raise ConfigError(str(exc).splitlines()[0]) from exc
    settings.validation = ValidationConfig.model_validate(filled)
    return settings
