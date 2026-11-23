"""Loading the settings: layered, and coerced to their types.

Precedence (lowest -> highest):

1. defaults declared on the models (:mod:`agentic_extractor.config`)
2. a YAML file (``--config path`` or ``AGX_CONFIG=path``) - see ``configs/*.yaml``
3. environment variables ``AGX__<SECTION>__<KEY>`` (e.g. ``AGX__VLM__MODEL=claude-sonnet-5-5``)
4. explicit overrides (``--set vlm.effort=max`` on the CLI, or ``overrides=`` in code)

Values coming from env vars / ``--set`` arrive as text, and the settings model converts each
to its field's type (so ``0123`` for a text field stays ``"0123"``). Lists and mappings
(``[a, b]``, ``{k: v}``) and ``null`` are read as YAML. A value bound for an untyped mapping
(``ocr.rapidocr_options.text_score=0.5``, ``vlm.litellm_options.temperature=0``), where no
field type would convert it, is read as a YAML scalar: ``0.5``, ``0``, ``true`` arrive typed.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any, get_args, get_origin

import yaml
from pydantic import BaseModel, ValidationError

from agentic_extractor.config import Settings
from agentic_extractor.environment import project_root

log = logging.getLogger(__name__)

ENV_PREFIX = "AGX__"
ENV_CONFIG_FILE = "AGX_CONFIG"


def deep_merge(base: dict[str, Any], override: Mapping[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for key, value in override.items():
        if isinstance(value, Mapping) and isinstance(merged.get(key), dict):
            merged[key] = deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def _nested(keys: list[str], value: Any) -> dict[str, Any]:
    out: dict[str, Any] = {keys[-1]: value}
    for key in reversed(keys[:-1]):
        out = {key: out}
    return out


class ConfigError(ValueError):
    """A mistake in what the user gave (a malformed --set, a profile, dataset or template file
    that does not load): theirs to fix, so the CLI reports it in one line and the API as a 400.
    Each loader turns its own failures into one, naming the file; any other exception is a bug.
    """


class SettingsRefused(ConfigError):
    """Values the settings model refuses (the API answers 422)."""


class MissingFile(ConfigError, FileNotFoundError):
    """A file the user named that is not there."""


class NotAPdf(ConfigError):
    """A file the user named to extract that is not a PDF (it does not start with ``%PDF``)."""


class UnreadablePdf(ConfigError):
    """A PDF that cannot be read: damaged, or encrypted (a user's file, not a bug)."""


def validation_summary(exc: ValidationError, what: str = "the settings") -> str:
    """A pydantic error in one line, without the values given (they may be secrets)."""
    first = exc.errors(include_input=False, include_url=False)[0]
    where = ".".join(str(part) for part in first["loc"]) or "$"
    return f"{where}: {first['msg']} ({exc.error_count()} problem(s) in {what})"


def read_yaml(path: Path, what: str) -> Any:
    """A YAML file the user named: :class:`MissingFile` if it is not there, :class:`ConfigError`
    naming it if it is not YAML."""
    if not path.is_file():
        raise MissingFile(f"file not found: {path}")
    try:
        return yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise ConfigError(f"{what} {path} is not valid YAML: {str(exc).splitlines()[0]}") from exc


def _scalar(raw: str) -> Any:
    """A --set or environment value. Lists, mappings and null are parsed as YAML; anything else
    stays a string for the settings model to convert to its field's type, so ``0123`` stays
    ``"0123"`` (YAML would read an octal 83) and ``no`` is not silently ``False``. Only a value
    bound for an untyped mapping is read further (:func:`_typed_for_mappings`)."""
    text = raw.strip()
    if text in ("", "null", "~"):
        return None
    if text[0] in "[{":
        try:
            return yaml.safe_load(text)
        except yaml.YAMLError as exc:
            raise ConfigError(f"cannot read {text!r} as a list or mapping: {exc}") from exc
    return raw


def _typed_for_mappings(model: type[BaseModel], data: dict[str, Any]) -> dict[str, Any]:
    """``data`` (text values from --set or the environment) with the values bound for an
    untyped mapping field (``dict[str, Any]``) read as YAML scalars; the rest as given."""
    out = dict(data)
    for key, value in data.items():
        info = model.model_fields.get(key)
        if info is None or not isinstance(value, dict):
            continue
        target = info.annotation
        if isinstance(target, type) and issubclass(target, BaseModel):
            out[key] = _typed_for_mappings(target, value)
        elif get_origin(target) is dict and get_args(target)[1:] == (Any,):
            out[key] = _yaml_scalars(value)
    return out


def _yaml_scalars(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _yaml_scalars(v) for k, v in value.items()}
    if not isinstance(value, str):
        return value
    try:
        parsed = yaml.safe_load(value)
    except yaml.YAMLError:
        return value
    return parsed if isinstance(parsed, (int, float, bool, str)) or parsed is None else value


def parse_overrides(items: Iterable[str]) -> dict[str, Any]:
    """``["vlm.model=x", "ocr.dpi=300"]`` -> nested dict."""
    result: dict[str, Any] = {}
    for item in items:
        if "=" not in item:
            raise ConfigError(f"override must look like section.key=value, got {item!r}")
        key, raw = item.split("=", 1)
        result = deep_merge(result, _nested(key.strip().split("."), _scalar(raw.strip())))
    return result


def env_overrides(environ: Mapping[str, str]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for name, raw in dict(environ).items():  # a snapshot: settings code may set variables
        if name.startswith(ENV_PREFIX) and len(name) > len(ENV_PREFIX):
            keys = [k.lower() for k in name[len(ENV_PREFIX) :].split("__")]
            result = deep_merge(result, _nested(keys, _scalar(raw)))
    return result


def load_settings(
    config_path: str | Path | None = None,
    overrides: Mapping[str, Any] | Iterable[str] | None = None,
    environ: Mapping[str, str] | None = None,
) -> Settings:
    """The settings: defaults, then the profile (``config_path``, else ``$AGX_CONFIG``, which
    like every folder setting is relative to the project root), then ``AGX__`` variables, then
    ``overrides``. Any mistake in them is a :class:`ConfigError` naming where it is."""
    environ = os.environ if environ is None else environ
    data: dict[str, Any] = {}
    path: Path | None = Path(config_path) if config_path else None
    if path is None and (named := environ.get(ENV_CONFIG_FILE)):
        given = Path(named).expanduser()
        path = given if given.is_absolute() else project_root() / given
        log.info("profile from %s: %s", ENV_CONFIG_FILE, path)
    if path is not None:
        loaded = read_yaml(path, "profile") or {}
        if not isinstance(loaded, dict):
            raise ConfigError(f"config file {path} must contain a mapping")
        data = deep_merge(data, loaded)
    data = deep_merge(data, _typed_for_mappings(Settings, env_overrides(environ)))
    if overrides:
        if isinstance(overrides, Mapping):  # from code: typed already
            extra = dict(overrides)
        else:
            extra = _typed_for_mappings(Settings, parse_overrides(overrides))
        data = deep_merge(data, extra)
    try:
        return Settings.model_validate(data)
    except ValidationError as exc:
        what = f"the settings (profile {path.name})" if path is not None else "the settings"
        raise SettingsRefused(validation_summary(exc, what)) from exc
