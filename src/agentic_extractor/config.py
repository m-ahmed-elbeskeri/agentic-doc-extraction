"""The settings, typed: one model per section of a profile (``pipeline:``, ``ocr:``, ...)
and :class:`Settings` over them, with every default. How they are loaded and layered (a
profile, ``AGX__`` variables, ``--set``) is :mod:`agentic_extractor.loading`."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

Strategy = Literal["auto", "rules", "vlm", "hybrid"]
RunStrategy = Literal["rules", "vlm", "hybrid"]  # what "auto" resolves to for a run
Effort = Literal["low", "medium", "high", "xhigh", "max"]
# The same choices as plain tuples, for CLI choices and the web app's controls.
STRATEGIES: tuple[str, ...] = get_args(Strategy)
# How many times an eval may run each case (agx eval --repeat, POST /api/eval "repeats").
MAX_EVAL_REPEATS = 20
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
        json_schema_extra={"folder": "if_file"},  # a path only when it names a YAML file
    )
    max_review_rounds: int = Field(
        1,
        ge=0,
        le=5,
        description="How many times flagged fields are sent for review. A field a model has "
        "answered is not asked again; a doubt left after the last round goes to a person.",
    )
    review_confidence_threshold: float = Field(
        0.9,
        ge=0,
        le=1,
        description="Fields read below this confidence go to review (offline: are flagged for "
        "a person); a review answer at least this confident settles the doubts about the "
        "reading. 0.9, not lower: OCR is often 87-89% sure of a misread.",
    )
    review_override_confidence: float = Field(
        0.0,
        ge=0,
        le=1,
        description="The confidence a reviewer needs to replace a value that passed every "
        "check; below it the value is kept and flagged for a person. Guards critical fields "
        "against a weak reviewer, at some cost in F1. 0 = off.",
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
    cache_dir: str | None = Field(
        ".cache/ocr",
        description="The OCR result cache; null disables it.",
        json_schema_extra={"folder": "dir", "settings_page": "OCR result cache.", "page_order": 2},
    )
    kept_results: list[str] = Field(
        default_factory=lambda: ["evals/ocr"],
        json_schema_extra={"folder": "dirs"},
        description="Read-only folders of OCR results kept with the project (laid out as "
        "cache_dir), read before the cache and before OCR runs: the bundled PDFs' results are "
        "kept in evals/ocr, so every platform reads the same text from them (`make keep-ocr`).",
    )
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
        description="Settings for a plug-in engine (ocr_engines.register); its factory reads "
        "them from the OcrConfig. The bundled engines have their own keys (rapidocr_options, "
        "tesseract_lang).",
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
        description="Settings for a plug-in provider (vlm.register_provider); its build and "
        "has_credentials read them from the VlmConfig. The bundled providers have their own "
        "keys (baml_provider, litellm_options, handoff_dir, ...).",
    )
    handoff_dir: str = Field(
        ".agx_handoff",
        description="handoff provider: where requests and answers are kept.",
        json_schema_extra={
            "folder": "dir",
            "settings_page": "Hand-off profiles: model requests are written here and answers "
            "read back.",
            "page_order": 3,
        },
    )
    handoff_answers: list[str] = Field(
        default_factory=list,
        json_schema_extra={"folder": "dirs"},
        description="handoff provider: folders of kept answers, searched before handoff_dir "
        "and never written to (evals/handoff holds the published ones).",
    )
    cache_dir: str | None = Field(
        ".cache/vlm",
        description="Response cache: identical requests are never re-billed.",
        json_schema_extra={
            "folder": "dir",
            "settings_page": "Model response cache: identical requests are never sent twice.",
            "page_order": 1,
        },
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

    def escalation(self) -> VlmConfig | None:
        """The cascade's stronger model as a config of its own: this one, with
        ``escalate_model`` as its model and the escalation prices as its prices. None when no
        escalation model is set."""
        if not self.escalate_model:
            return None
        return self.model_copy(
            update={
                "model": self.escalate_model,
                "price_input_per_mtok": self.escalate_price_input_per_mtok,
                "price_output_per_mtok": self.escalate_price_output_per_mtok,
            }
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
        ]
    )
    extra_email_domains: list[str] = Field(
        default_factory=list,
        description="Known domains added to known_email_domains: a form's own. The hand-off "
        "profiles add the test form's example.com, which their kept answers' questions show.",
    )
    email_domain_min_similarity: float = 0.8

    def email_domains(self) -> list[str]:
        """Every known domain: the providers', then this profile's own."""
        return [*self.known_email_domains, *self.extra_email_domains]


class ValidationConfig(BaseModel):
    """Each form's own rule settings, under its template id: ``validation.<template_id>.<key>``.

    A form declares them in its settings model (``FormContract.settings``) and its rules read
    them with ``FormSettings.from_config``. The forms are not known here, so
    ``registries.check_settings`` checks the keys and fills in the defaults after loading."""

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
    order: int | None = Field(
        None,
        description="Where the web app's pipeline picker lists this profile in its strategy's "
        "group, lowest first, before the profiles that give none (null).",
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
    flush_timeout_s: float = Field(
        2.0,
        ge=0,
        description="How long the end of a run waits for its spans to be sent (a collector "
        "that is down must not hold the run up).",
    )


@dataclass(frozen=True)
class FolderSetting:
    """A setting that names a folder of the project (or, ``kind`` "if_file", a YAML file): made
    absolute under the project root for a run, shown relative to it in a report; with
    ``settings_page``, also a folder variable the web app's Settings page offers
    (``AGX__<SECTION>__<KEY>``)."""

    section: str
    key: str
    kind: str  # "dir" | "dirs" (a list of folders) | "if_file"
    default: Any
    settings_page: str | None = None
    page_order: int = 0  # where the Settings page lists it among the others

    @property
    def variable(self) -> str:
        return f"AGX__{self.section}__{self.key}".upper()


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

    def model_configs(self) -> list[VlmConfig]:
        """The model configs a run calls: the main one, and the escalation model's when the
        strategy is hybrid (the only one with a cascade), or auto (which may become hybrid).
        For credentials and the web app's "ready" check; an offline run calls none of them."""
        cascade = self.pipeline.strategy in ("hybrid", "auto")
        stronger = self.vlm.escalation() if cascade else None
        return [self.vlm] if stronger is None else [self.vlm, stronger]


def folder_settings() -> list[FolderSetting]:
    """Every folder setting, from the fields that say they are one (``json_schema_extra``'s
    ``folder``): the one list resolve_paths, shown_paths and the Settings page read."""
    out: list[FolderSetting] = []
    for section, info in Settings.model_fields.items():
        model = info.annotation
        if not (isinstance(model, type) and issubclass(model, BaseModel)):
            continue
        for key, field_info in model.model_fields.items():
            extra = field_info.json_schema_extra
            if not isinstance(extra, dict) or "folder" not in extra:
                continue
            page = extra.get("settings_page")
            order = extra.get("page_order", 0)
            out.append(
                FolderSetting(
                    section,
                    key,
                    str(extra["folder"]),
                    field_info.get_default(call_default_factory=True),
                    str(page) if page else None,
                    order if isinstance(order, int) else 0,
                )
            )
    return out
