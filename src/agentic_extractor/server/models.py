"""The API's answers, as response models: what ``/api/docs`` and ``/api/openapi.json`` describe.

Each route names its model (``response_model=``); FastAPI checks the answer against it and
writes it out. They mirror what the routes return, key for key: the contract test
(``tests/integration/test_api_contract.py``) proves the JSON is the same. Every model also
lets through keys it does not list (``extra="allow"``), so a key added to a route and not
here is still sent, never silently dropped. Numbers that may be whole or not are
``int | float``, so a whole number is never rewritten as ``1.0``.

What is read back from a saved file (a run's results, a case's kept report) is served as it
was saved, so old runs still load: those parts are ``dict[str, Any]``, as are a form's own
documents (each form has its own schema) and the settings dump. A live run's report is the
typed :class:`~agentic_extractor.core.shapes.RunReport`.
"""

from __future__ import annotations

from typing import Any, NotRequired

from pydantic import ConfigDict, with_config
from typing_extensions import TypedDict

from agentic_extractor.core.shapes import RunReport

Number = int | float
_open = with_config(ConfigDict(extra="allow"))


# --------------------------------------------------------------------------- jobs
@_open
class JobSummary(TypedDict):
    """A job on the queue; the work's own fields (``filename``, ``profile``, ``kind``, an
    eval's ``name``) follow these."""

    id: str
    status: str  # queued | running | done | failed | cancelled
    position: int | None  # jobs ahead of this one, while it is queued
    created: float
    waited_s: Number
    elapsed_s: Number | None
    error: str | None
    progress: str | None
    stopping: bool


@_open
class JobAccepted(JobSummary):
    status_url: str


@_open
class JobStatus(JobSummary):
    result: NotRequired[Any]  # once done: the extraction, or the eval run


@_open
class JobList(TypedDict):
    stats: dict[str, int]
    jobs: list[JobSummary]


# --------------------------------------------------------------------------- extraction
@_open
class SchemaProblem(TypedDict):
    path: str
    message: str
    source: str  # json-schema | pydantic


@_open
class ValidationReport(TypedDict):
    valid: bool
    errors: list[SchemaProblem]


@_open
class RunPage(TypedDict):
    """A page of a run, in pixels of its image."""

    number: int
    width: int
    height: int
    text_layer: bool
    sections: list[str]


@_open
class GoldenScore(TypedDict):
    case_id: str
    metrics: dict[str, Number]
    fields: list[dict[str, Any]]


@_open
class RunConfig(TypedDict):
    file: str | None
    name: str
    strategy: str
    provider: str
    model: str


@_open
class Extraction(TypedDict):
    run_id: str
    filename: str
    document: dict[str, Any]
    report: RunReport
    validation: ValidationReport
    pages: list[RunPage]
    golden: GoldenScore | None  # scored when a dataset has this PDF's label
    config: RunConfig


# --------------------------------------------------------------------------- meta
@_open
class Profile(TypedDict):
    name: str
    settings: dict[str, Any]
    yaml: str


@_open
class ProfileSummary(TypedDict):
    file: str
    name: str
    description: str
    # The rest only for a profile that loads (one that does not says why in its description).
    strategy: NotRequired[str]
    provider: NotRequired[str]
    model: NotRequired[str | None]
    tracing: NotRequired[bool]
    plan: NotRequired[dict[str, list[dict[str, str]]]]
    ready: NotRequired[bool]
    values: NotRequired[dict[str, Any]]


@_open
class MetaTracing(TypedDict):
    enabled: bool
    endpoint: str | None


@_open
class MetaVlm(TypedDict):
    provider: str
    model: str | None
    credentials: bool


@_open
class TemplateSection(TypedDict):
    key: str
    title: str


@_open
class MetaTemplate(TypedDict):
    id: str
    name: str
    sections: list[TemplateSection]
    groups: dict[str, str]
    labels: dict[str, str]
    acronyms: list[str]
    fields: int


@_open
class Meta(TypedDict):
    version: str
    strategies: list[str]
    profiles: list[ProfileSummary]  # a summary of each, or of why it does not load
    profile_order: list[str]
    default_profile: str | None  # AGX_CONFIG's file in the configs folder
    tunables: list[dict[str, Any]]  # each control's own keys (a slider, a menu, a switch)
    tracing: MetaTracing
    samples: list[str]
    default_sample: str | None
    vlm: MetaVlm
    template: MetaTemplate
    folders: dict[str, str]


# --------------------------------------------------------------------------- datasets
@_open
class DatasetSummary(TypedDict):
    file: str
    name: str
    description: str
    cases: int
    pages: int
    fields: int
    critical_fields: int
    default: bool
    modified: str


@_open
class DatasetCase(TypedDict):
    id: str
    description: str
    tags: list[str]
    input: str
    golden: str
    pages: int
    fields: int
    sections: list[str]
    thresholds: dict[str, Any]


@_open
class Dataset(TypedDict):
    file: str
    name: str
    description: str
    critical_fields: list[str]
    cases: list[DatasetCase]


@_open
class LabelledCase(TypedDict):
    id: str
    description: str
    input: str
    document: dict[str, Any]
    annotations: dict[str, Any]


@_open
class PooledCase(TypedDict):
    id: str
    description: str
    input: str
    tags: list[str]
    pages: int
    fields: int
    datasets: list[str]


@_open
class CaseAdded(TypedDict):
    case_id: str
    golden: str
    input: str
    dataset_file: str


@_open
class CaseSaved(TypedDict):
    saved: str


@_open
class DatasetDeleted(TypedDict):
    deleted: str


# --------------------------------------------------------------------------- evals
@_open
class EvalRunSummary(TypedDict):
    name: str
    baseline: bool
    strategy: str
    dataset_name: str | None
    config: dict[str, Any]
    passed: bool
    gated: bool
    elapsed_s: Number  # one pass over the dataset: each case's mean over its repeats
    elapsed_total_s: Number  # every repeat of every case
    usd: Number | None  # one pass, as elapsed_s
    usd_total: Number | None  # every repeat
    usd_estimated: bool
    created: str
    critical_accuracy: Number | None  # the worst case's
    repeats: int  # the most times a case ran (1: once each)
    all_critical_right: dict[str, int] | None  # {"right", "of"}: the worst case's repeats
    cases: list[dict[str, Any]]


@_open
class EvalRun(TypedDict):
    """A saved run (``eval_results.json``), as it was saved, with its name."""

    name: str


@_open
class PdfPage(TypedDict):
    """A page of a PDF, in points."""

    number: int
    width: Number
    height: Number
    text_layer: bool
    sections: list[str]


@_open
class CaseReport(TypedDict):
    input: str
    report: dict[str, Any]  # as the run kept it
    pages: list[PdfPage]


# --------------------------------------------------------------------------- settings
@_open
class EnvVar(TypedDict):
    name: str
    group: str
    secret: bool
    help: str
    set: bool
    preview: str | None
    source: str | None  # .env | environment
    editable: bool


@_open
class EnvListing(TypedDict):
    editable: bool
    dotenv: str
    root: str
    vars: list[EnvVar]


class Health(TypedDict):
    status: str


@_open
class Session(TypedDict):
    token_required: bool
