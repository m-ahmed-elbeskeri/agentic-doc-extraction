"""Typed, layered configuration.

Precedence (lowest -> highest):

1. defaults declared on the models below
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

import ipaddress
import os
import re
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any, Literal, get_args, get_origin

import yaml
from pydantic import BaseModel, ConfigDict, Field

ENV_PREFIX = "AGX__"
ENV_CONFIG_FILE = "AGX_CONFIG"
TOKEN_VAR = "AGX_API_TOKEN"  # noqa: S105  (the variable's name, not a token)
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "[::1]")  # this machine, as a Host header names it
DOTENV_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$")


def is_loopback(host: str) -> bool:
    """Whether ``host`` (an address or ``localhost``) is this machine only."""
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:  # a host name: it may resolve to any interface
        return False


def project_root() -> Path:
    """Where the project's folders are (configs/, evals/, data/): ``$AGX_PROJECT_ROOT``, else
    the first of the current folder and the source checkout that has ``evals/suite.yaml``."""
    if env := os.environ.get("AGX_PROJECT_ROOT"):
        return Path(env).resolve()
    for candidate in (Path.cwd(), Path(__file__).resolve().parents[2]):
        if (candidate / "evals" / "suite.yaml").exists():
            return candidate
    return Path.cwd()


def resolve_paths(given: Settings, root: Path) -> Settings:
    """A copy of ``given`` with its relative folders (the OCR and response caches, the hand-off
    folders) made absolute under the project ``root``: they belong to the project, whatever
    folder the CLI or the server was started from. Used by both."""
    settings = given.model_copy(deep=True)

    def under_root(value: str) -> str:
        path = Path(value).expanduser()
        return str(path if path.is_absolute() else root / path)

    for section in (settings.ocr, settings.vlm):
        if section.cache_dir:
            section.cache_dir = under_root(section.cache_dir)
    settings.vlm.handoff_dir = under_root(settings.vlm.handoff_dir)
    settings.vlm.handoff_answers = [under_root(p) for p in settings.vlm.handoff_answers]
    return settings


def shown_paths(dump: dict[str, Any], root: Path) -> dict[str, Any]:
    """A settings dump (``model_dump(mode="json")``) with the folders :func:`resolve_paths`
    made absolute shown relative to the project ``root`` again, where they are inside it: a run
    report does not carry the machine's own folder names."""

    def shown(value: Any) -> Any:
        if not isinstance(value, str):
            return value
        path = Path(value)
        if path.is_absolute() and path.is_relative_to(root):
            return path.relative_to(root).as_posix()
        return value

    out = {k: dict(v) if isinstance(v, dict) else v for k, v in dump.items()}
    for section, key in (("ocr", "cache_dir"), ("vlm", "cache_dir"), ("vlm", "handoff_dir")):
        if isinstance(out.get(section), dict) and key in out[section]:
            out[section][key] = shown(out[section][key])
    if isinstance(out.get("vlm"), dict) and isinstance(out["vlm"].get("handoff_answers"), list):
        out["vlm"]["handoff_answers"] = [shown(p) for p in out["vlm"]["handoff_answers"]]
    return out


def read_dotenv(path: Path) -> dict[str, str]:
    """The ``KEY=value`` lines of a ``.env`` file (``export`` and quotes allowed, ``#`` a
    comment); empty if there is none."""
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("#"):
            continue
        if m := DOTENV_LINE.match(line):
            raw = m.group(2)
            if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "'\"":
                raw = raw[1:-1]
            values[m.group(1)] = raw
    return values


def load_dotenv(path: Path) -> list[str]:
    """Load ``KEY=value`` lines into ``os.environ`` without overriding what is already set
    (the CLI and the server both read the project's ``.env``); the names loaded."""
    loaded = []
    for name, value in read_dotenv(path).items():
        if name not in os.environ:
            os.environ[name] = value
            loaded.append(name)
    return loaded


def default_suite() -> Path:
    """The eval suite when none is named: ``$AGX_SUITE`` (relative to the project root, as
    the server reads it), else the project's ``evals/suite.yaml``."""
    root = project_root()
    path = Path(os.environ.get("AGX_SUITE") or "evals/suite.yaml").expanduser()
    return path if path.is_absolute() else root / path


Strategy = Literal["auto", "rules", "vlm", "hybrid"]
RunStrategy = Literal["rules", "vlm", "hybrid"]  # what "auto" resolves to for a run
Effort = Literal["low", "medium", "high", "xhigh", "max"]
# The same choices as plain tuples, for CLI choices and the web app's controls.
STRATEGIES: tuple[str, ...] = get_args(Strategy)
EFFORTS: tuple[str, ...] = get_args(Effort)


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True)


class PipelineConfig(_Section):
    strategy: Strategy = Field(
        "rules",
        description="rules = offline OCR+layout rules (the default: nothing leaves the "
        "machine); vlm = vision-LLM extraction; hybrid = rules, then VLM reviews flagged "
        "fields; auto = hybrid if VLM credentials are available, otherwise rules.",
    )
    template: str = Field(
        "aj_bell_bare_trust",
        description="Packaged form template name, or a path to a template YAML file.",
    )
    max_review_rounds: int = Field(
        1,
        ge=0,
        le=5,
        description="Review rounds. A round asks only about fields no model has answered: a "
        "field answered once is not asked again, and a doubt left after it goes to a person.",
    )
    review_confidence_threshold: float = Field(
        0.75,
        ge=0,
        le=1,
        description="Candidates below this confidence are sent for review; a review answer "
        "at least this sure settles the doubts about how a field was read.",
    )
    review_override_confidence: float = Field(
        0.0,
        ge=0,
        le=1,
        description="A reviewer may replace a value that passed every check only at this "
        "confidence or above; otherwise the value is kept and flagged for a person. 0 = off "
        "(it protects critical fields from a weak reviewer, at some cost in F1).",
    )


class OcrConfig(_Section):
    engine: str = Field("rapidocr", description="rapidocr | tesseract | any registered engine")
    dpi: int = Field(200, ge=72, le=600)
    use_text_layer: bool = Field(True, description="Use a PDF's embedded text when present.")
    min_text_layer_chars: int = 40
    workers: int = Field(
        2,
        ge=1,
        le=32,
        description="Pages OCR'd at once in this process, shared by every document in flight "
        "(concurrent requests queue for these slots instead of oversubscribing the CPU).",
    )
    threads_per_worker: int | None = Field(
        None,
        ge=1,
        le=64,
        description="ONNX Runtime threads per OCR worker. Null = physical cores / workers, "
        "which measured fastest (scripts/bench.py; docs/DEPLOYMENT.md).",
    )
    cache_dir: str | None = ".cache/ocr"
    tesseract_lang: str = "eng"
    reread_dpi: int = Field(300, ge=100, le=600, description="The cross-check's resolution.")
    cross_check: bool = Field(
        False,
        description="Second, independent OCR read of each handwritten answer (at reread_dpi). "
        "Where the two reads disagree after normalisation, the field is queued for review.",
    )
    rapidocr_options: dict[str, Any] = Field(
        default_factory=lambda: {"text_score": 0.3, "max_side_len": 2400},
        description="Passed to RapidOCR(); see rapidocr_onnxruntime/config.yaml for keys.",
    )
    options: dict[str, Any] = Field(
        default_factory=dict,
        description="Settings of a plug-in engine (ocr_engines.register), which reads them "
        "from the OcrConfig its factory is given. The bundled engines keep their own keys "
        "(rapidocr_options, tesseract_lang).",
    )


class MarksConfig(_Section):
    """Pixel heuristics for pen marks: tick boxes, strike-throughs and signatures (0-255
    levels): the ``marks:`` section."""

    dark_level: int = 110
    pen_max_gray: int = 190
    pen_min_blue_shift: int = Field(7, description="Ballpoint ink is bluer than toner (B-R).")
    print_max_gray: int = 150
    print_max_blue_shift: int = 5
    print_dilation_px: int = 3
    checkbox_min_ink: float = 0.002
    signature_min_ink: float = 0.004
    strike_min_median: float = Field(0.004, description="Below this, no option is struck.")
    strike_max_ratio: float = Field(
        0.65, description="The kept option's ink must be <= ratio * the runner-up's."
    )


class VlmConfig(_Section):
    provider: str = Field(
        "anthropic",
        description="anthropic = Claude via the official SDK; litellm = any LiteLLM model "
        "string (gpt-4.1, gemini/gemini-2.5-pro, ollama/qwen2.5vl, ...); baml = typed BAML "
        "functions with schema-aligned parsing (see baml_src/); handoff = write each request "
        "to handoff_dir and read back an answer written by someone else (no API call); or "
        "any provider added with agentic_extractor.vlm.register_provider.",
    )
    baml_provider: str = Field(
        "anthropic", description="BAML client provider: anthropic | openai | openai-generic | ..."
    )
    model: str = "claude-opus-5-5"
    effort: Effort | None = Field("high", description="Anthropic output_config.effort.")
    thinking: Literal["adaptive"] | None = Field(
        "adaptive", description="Anthropic thinking mode (null to omit the parameter)."
    )
    max_tokens: int = 16000
    base_url: str | None = None
    api_key_env: str | None = Field(
        None, description="Env var holding the API key (provider default if unset)."
    )
    timeout_s: float = 300.0
    max_retries: int = 3
    max_concurrency: int = Field(4, ge=1, le=16)
    image_max_side: int = Field(1568, ge=512, le=4096)
    refusal_fallbacks: bool = Field(
        True,
        description="Anthropic server-side refusal fallback (fallbacks='default'), sent only "
        "to models that have it (vlm/models.py: not Claude Haiku 5.5 or an unlisted model).",
    )
    temperature: float | None = Field(None, description="litellm provider only.")
    litellm_options: dict[str, Any] = Field(
        default_factory=dict, description="Extra kwargs for litellm.completion()."
    )
    options: dict[str, Any] = Field(
        default_factory=dict,
        description="Settings of a plug-in provider (vlm.register_provider), which reads them "
        "from the VlmConfig its build and has_credentials are given. The bundled providers "
        "keep their own keys (baml_provider, litellm_options, handoff_dir, ...).",
    )
    handoff_dir: str = Field(
        ".agx_handoff", description="handoff provider: where requests and answers are kept."
    )
    handoff_answers: list[str] = Field(
        default_factory=list,
        description="handoff provider: folders of kept answers, searched before handoff_dir "
        "and never written to (evals/handoff holds the published ones).",
    )
    cache_dir: str | None = Field(
        ".cache/vlm", description="Response cache: identical requests are never re-billed."
    )
    # Cost reporting. Null: the model's price from vlm/prices.py (unpriced if it is not
    # there); a number overrides it (0 for a local model).
    price_input_per_mtok: float | None = Field(
        None, ge=0, description="USD per million input tokens (null: the model's list price)."
    )
    price_output_per_mtok: float | None = Field(
        None, ge=0, description="USD per million output tokens (null: the model's list price)."
    )
    # Review cascade: a cheap model reviews the flagged fields; any answer it gives below
    # `escalate_below` confidence is asked again of `escalate_model`, which has the last word.
    escalate_model: str | None = Field(
        None, description="Stronger model for low-confidence review answers (null = no cascade)."
    )
    escalate_below: float = Field(
        0.9, ge=0, le=1, description="Re-ask review answers below this confidence."
    )
    escalate_price_input_per_mtok: float | None = Field(
        None, ge=0, description="Escalation model, USD per million input tokens (null: list)."
    )
    escalate_price_output_per_mtok: float | None = Field(
        None, ge=0, description="Escalation model, USD per million output tokens (null: list)."
    )


class NormalizationConfig(_Section):
    title_case_names: bool = True
    title_case_addresses: bool = True
    day_first_dates: bool = True
    country_aliases: dict[str, str] = Field(
        default_factory=lambda: {
            "uk": "United Kingdom",
            "u.k.": "United Kingdom",
            "u.k": "United Kingdom",
            "gb": "United Kingdom",
            "gbr": "United Kingdom",
            "great britain": "United Kingdom",
            "britain": "United Kingdom",
            "england": "United Kingdom",
            "scotland": "United Kingdom",
            "wales": "United Kingdom",
            "northern ireland": "United Kingdom",
            "united kingdom": "United Kingdom",
            "usa": "United States",
            "us": "United States",
            "u.s.a.": "United States",
            "united states of america": "United States",
        }
    )
    known_email_domains: list[str] = Field(
        default_factory=lambda: [
            "gmail.com",
            "googlemail.com",
            "outlook.com",
            "hotmail.com",
            "hotmail.co.uk",
            "live.co.uk",
            "yahoo.com",
            "yahoo.co.uk",
            "icloud.com",
            "btinternet.com",
            "sky.com",
            "aol.com",
            "protonmail.com",
            "example.com",
        ]
    )
    email_domain_min_similarity: float = 0.8


class ValidationConfig(BaseModel):
    """The settings of the forms' own rules. None are generic: each form declares its own in a
    settings model (``FormContract.settings``), and this section holds every registered form's
    under its template id, so ``validation.<template_id>.<key>`` in a profile or ``--set``
    reaches the form's rules (which read them with ``FormSettings.from_config``). The forms
    are not known here: ``registries.check_settings`` checks the keys and fills in each
    form's defaults once the settings are loaded."""

    model_config = ConfigDict(extra="allow", validate_assignment=True)


class OutputConfig(_Section):
    indent: int = 2


class LoggingConfig(_Section):
    level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    json_format: bool = False


class ProfileConfig(_Section):
    name: str = Field("Defaults", description="Shown in the web app and eval reports.")
    description: str = ""
    gate: str | None = Field(
        None,
        description="The eval suite's quality gate for this profile (a key of a case's "
        "thresholds); null: the gate of its strategy.",
    )


class TracingConfig(_Section):
    enabled: bool = Field(False, description="Export OpenTelemetry spans for every run.")
    endpoint: str = Field(
        "http://localhost:6006/v1/traces",
        description="OTLP/HTTP traces URL. Phoenix: http://localhost:6006/v1/traces; Langfuse: "
        "<host>/api/public/otel/v1/traces; LangSmith: https://api.smith.langchain.com/otel/v1/traces",
    )
    headers: dict[str, str] = Field(
        default_factory=dict,
        description="Extra OTLP headers. ${VAR} is read from the environment, so keys stay out "
        "of config files.",
    )
    project: str = Field("agentic-extractor", description="Project the traces are filed under.")
    service_name: str = "agentic-extractor"
    trace_url: str | None = Field(
        "http://localhost:6006/redirects/traces/{trace_id}",
        description="Link template shown in the web app and reports ({trace_id}, {project}).",
    )
    capture_content: bool = Field(
        False, description="Put extracted values on spans. Off by default: they are personal data."
    )
    console: bool = Field(False, description="Also print spans to stderr (debugging).")


class Settings(_Section):
    profile: ProfileConfig = Field(default_factory=ProfileConfig)
    pipeline: PipelineConfig = Field(default_factory=PipelineConfig)
    ocr: OcrConfig = Field(default_factory=OcrConfig)
    marks: MarksConfig = Field(default_factory=MarksConfig)
    vlm: VlmConfig = Field(default_factory=VlmConfig)
    normalization: NormalizationConfig = Field(default_factory=NormalizationConfig)
    validation: ValidationConfig = Field(default_factory=ValidationConfig)
    output: OutputConfig = Field(default_factory=OutputConfig)
    logging: LoggingConfig = Field(default_factory=LoggingConfig)
    tracing: TracingConfig = Field(default_factory=TracingConfig)


# --------------------------------------------------------------------------- loading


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
    """A mistake in the settings given (a malformed --set, a config file that is not a mapping):
    the user's to fix, so the CLI reports it in one line."""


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
    for name, raw in environ.items():
        if name.startswith(ENV_PREFIX) and len(name) > len(ENV_PREFIX):
            keys = [k.lower() for k in name[len(ENV_PREFIX) :].split("__")]
            result = deep_merge(result, _nested(keys, _scalar(raw)))
    return result


def load_settings(
    config_path: str | Path | None = None,
    overrides: Mapping[str, Any] | Iterable[str] | None = None,
    environ: Mapping[str, str] | None = None,
) -> Settings:
    environ = os.environ if environ is None else environ
    data: dict[str, Any] = {}
    path = config_path or environ.get(ENV_CONFIG_FILE)
    if path:
        loaded = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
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
    return Settings.model_validate(data)
