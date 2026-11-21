"""Typed, layered configuration.

Precedence (lowest -> highest):

1. defaults declared on the models below
2. a YAML file (``--config path`` or ``AGX_CONFIG=path``) - see ``configs/*.yaml``
3. environment variables ``AGX__<SECTION>__<KEY>`` (e.g. ``AGX__VLM__MODEL=claude-sonnet-5-5``)
4. explicit overrides (``--set vlm.effort=max`` on the CLI, or ``overrides=`` in code)

Values coming from env vars / ``--set`` are parsed as YAML scalars, so ``true``, ``200``
and ``0.5`` arrive typed.
"""

from __future__ import annotations

import os
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field

ENV_PREFIX = "AGX__"
ENV_CONFIG_FILE = "AGX_CONFIG"

Strategy = Literal["auto", "rules", "vlm", "hybrid"]
Effort = Literal["low", "medium", "high", "xhigh", "max"]


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True)


class PipelineConfig(_Section):
    strategy: Strategy = Field(
        "auto",
        description="rules = offline OCR+layout rules; vlm = vision-LLM extraction; "
        "hybrid = rules, then VLM reviews flagged fields; auto = hybrid if VLM "
        "credentials are available, otherwise rules.",
    )
    template: str = Field(
        "aj_bell_bare_trust",
        description="Packaged form template name, or a path to a template YAML file.",
    )
    max_review_rounds: int = Field(1, ge=0, le=5)
    review_confidence_threshold: float = Field(
        0.75, ge=0, le=1, description="Candidates below this confidence are sent for review."
    )
    review_override_confidence: float = Field(
        0.0,
        ge=0,
        le=1,
        description="A reviewer may replace a value that passed every check only at this "
        "confidence or above; otherwise the value is kept and flagged for a person. 0 = off "
        "(experiment 11: it protects critical fields from a weak reviewer but costs F1).",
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
    reread_regions: bool = Field(
        False,
        description="Experimental second OCR pass over each answer at reread_dpi. Off by "
        "default: on the golden set it did not beat single-pass OCR (see docs/EVALUATION.md).",
    )
    reread_dpi: int = Field(300, ge=100, le=600)
    cross_check: bool = Field(
        False,
        description="Second, independent OCR read of each handwritten answer (at reread_dpi). "
        "Where the two reads disagree after normalisation, the field is queued for review.",
    )
    rapidocr_options: dict[str, Any] = Field(
        default_factory=lambda: {"text_score": 0.3, "max_side_len": 2400},
        description="Passed to RapidOCR(); see rapidocr_onnxruntime/config.yaml for keys.",
    )


class VisionConfig(_Section):
    """Pixel heuristics for tick boxes, strike-throughs and signatures (0-255 levels)."""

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
    provider: Literal["anthropic", "litellm", "baml", "handoff"] = Field(
        "anthropic",
        description="anthropic = Claude via the official SDK; litellm = any LiteLLM model "
        "string (gpt-4.1, gemini/gemini-2.5-pro, ollama/qwen2.5vl, ...); baml = typed BAML "
        "functions with schema-aligned parsing (see baml_src/); handoff = write each request "
        "to handoff_dir and read back an answer written by someone else (no API call).",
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
        True, description="Anthropic server-side refusal fallback (fallbacks='default')."
    )
    temperature: float | None = Field(None, description="litellm provider only.")
    litellm_options: dict[str, Any] = Field(
        default_factory=dict, description="Extra kwargs for litellm.completion()."
    )
    handoff_dir: str = Field(
        ".agx_handoff", description="handoff provider: where requests and answers are kept."
    )
    cache_dir: str | None = Field(
        ".cache/vlm", description="Response cache: identical requests are never re-billed."
    )
    price_input_per_mtok: float | None = Field(
        4.0, ge=0, description="USD per million input tokens, for cost reporting (null = unpriced)."
    )
    price_output_per_mtok: float | None = Field(
        20.0,
        ge=0,
        description="USD per million output tokens, for cost reporting (null = unpriced).",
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
        None, ge=0, description="USD per million input tokens for the escalation model."
    )
    escalate_price_output_per_mtok: float | None = Field(
        None, ge=0, description="USD per million output tokens for the escalation model."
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


class ValidationConfig(_Section):
    strict_nino_prefix: bool = Field(
        False, description="Treat a NINO prefix HMRC never issues as an error, not a warning."
    )
    trustee_min_age: int = 18
    beneficiary_max_age: int = 18


class OutputConfig(_Section):
    indent: int = 2


class LoggingConfig(_Section):
    level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    json_format: bool = False


class ProfileConfig(_Section):
    name: str = Field("Defaults", description="Shown in the web app and eval reports.")
    description: str = ""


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
    vision: VisionConfig = Field(default_factory=VisionConfig)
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


def _scalar(raw: str) -> Any:
    try:
        return yaml.safe_load(raw)
    except yaml.YAMLError:
        return raw


def parse_overrides(items: Iterable[str]) -> dict[str, Any]:
    """``["vlm.model=x", "ocr.dpi=300"]`` -> nested dict."""
    result: dict[str, Any] = {}
    for item in items:
        if "=" not in item:
            raise ValueError(f"override must look like section.key=value, got {item!r}")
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
            raise ValueError(f"config file {path} must contain a mapping")
        data = deep_merge(data, loaded)
    data = deep_merge(data, env_overrides(environ))
    if overrides:
        extra = overrides if isinstance(overrides, Mapping) else parse_overrides(overrides)
        data = deep_merge(data, extra)
    return Settings.model_validate(data)
