"""FastAPI backend for the web app.

GET  /api/meta                         profiles, samples, strategies, template, agents
POST /api/extract                      run the pipeline on an upload or a bundled sample
POST /api/jobs                         queue an extraction; returns 202 and a job id
GET  /api/jobs[/{id}]                  job status (queued with position, running, done, failed)
GET  /api/runs/{id}/pages/{n}          rendered page image of a run (PNG)
POST /api/validate                     JSON-Schema + Pydantic validation of a document
GET  /api/dataset                      golden cases with stats
GET  /api/dataset/{case_id}            golden JSON + labelling evidence
PUT  /api/dataset/{case_id}            update a golden label
POST /api/dataset                      add a new case from a playground run
GET  /api/documents/{name}/pages/{n}   rendered page of a dataset PDF
GET  /api/datasets                     the eval datasets (suite files), with counts
POST /api/datasets                     create one; PUT/DELETE /api/datasets/{file} edit or delete
GET  /api/datasets/cases               every case in any dataset (to build datasets from)
POST /api/eval                         run the eval suite (or another dataset: {"suite": file})
GET  /api/eval/runs[/{name}]           past eval runs
GET  /api/eval/runs/{name}/cases/{id}  a run's extraction report for one case (boxes, checks)
/                                      the built React app (web/ -> server/static)
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import uuid
from collections import OrderedDict
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

import pymupdf
import yaml
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ValidationError

from agentic_extractor import __version__
from agentic_extractor.config import Settings, load_settings
from agentic_extractor.evaluation import Suite, compare_documents, run_suite
from agentic_extractor.evaluation.report import write_reports
from agentic_extractor.evaluation.suite import append_case, edit_suite, new_suite, raw_cases
from agentic_extractor.models import BareTrustApplication
from agentic_extractor.paths import flatten
from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult
from agentic_extractor.schema import validate_document
from agentic_extractor.server.env import check_path, describe, load_dotenv, write
from agentic_extractor.server.jobs import JobQueue, QueueFull
from agentic_extractor.template import load_template
from agentic_extractor.vlm import credentials_available

STATIC_DIR = Path(__file__).with_name("static")
MAX_RUNS = 16


def project_root() -> Path:
    """$AGX_PROJECT_ROOT, else the first of cwd / the source checkout with evals/suite.yaml."""
    if env := os.environ.get("AGX_PROJECT_ROOT"):
        return Path(env).resolve()
    for candidate in (Path.cwd(), Path(__file__).resolve().parents[3]):
        if (candidate / "evals" / "suite.yaml").exists():
            return candidate
    return Path.cwd()


class RunStore:
    """Recent Playground runs: the PDF each came from and its page count, so page images can
    be rendered again on request. Page images themselves are not kept (about 12 MB a page at
    200 dpi), which keeps the server's memory flat however many runs it has served."""

    def __init__(self, limit: int = MAX_RUNS) -> None:
        self.limit = limit
        self._runs: OrderedDict[str, tuple[int, Path]] = OrderedDict()

    def add(self, result: ExtractionResult, pdf: Path) -> str:
        run_id = uuid.uuid4().hex[:12]
        self._runs[run_id] = (len(result.state.pages), pdf)
        while len(self._runs) > self.limit:
            self._runs.popitem(last=False)
        return run_id

    def get(self, run_id: str) -> tuple[int, Path]:
        if run_id not in self._runs:
            raise HTTPException(404, "run expired or unknown - run the extraction again")
        return self._runs[run_id]


class ValidateBody(BaseModel):
    document: dict[str, Any]


class EvalBody(BaseModel):
    suite: str | None = None  # a dataset file from /api/datasets; None: the default ($AGX_SUITE)
    strategy: str | None = None  # None: whatever the profile says
    cases: list[str] = []
    profile: str | None = None
    model: str | None = None
    overrides: dict[str, Any] = {}  # dotted keys, e.g. {"pipeline.max_review_rounds": 2}
    label: str | None = None


class EnvBody(BaseModel):
    value: str | None = None  # None unsets
    persist: bool = False


# Settings the web app offers as controls. Anything else goes through a profile.
TUNABLES: list[dict[str, Any]] = [
    {"key": "vlm.model", "label": "Model", "type": "text", "group": "Model"},
    {
        "key": "vlm.provider",
        "label": "Provider",
        "type": "select",
        "options": ["anthropic", "litellm", "baml"],
        "group": "Model",
    },
    {
        "key": "vlm.effort",
        "label": "Effort",
        "type": "select",
        "options": ["low", "medium", "high", "xhigh", "max"],
        "group": "Model",
        "help": "Claude only: how much the model reasons before answering.",
    },
    {
        "key": "pipeline.review_confidence_threshold",
        "label": "Review below confidence",
        "type": "number",
        "min": 0,
        "max": 1,
        "step": 0.05,
        "group": "Pipeline",
        "help": "Hybrid: fields under this confidence get a second look from the model.",
    },
    {
        "key": "pipeline.max_review_rounds",
        "label": "Review rounds",
        "type": "number",
        "min": 0,
        "max": 5,
        "step": 1,
        "group": "Pipeline",
    },
    {
        "key": "ocr.dpi",
        "label": "OCR resolution (dpi)",
        "type": "number",
        "min": 100,
        "max": 400,
        "step": 50,
        "group": "OCR",
    },
    {
        "key": "ocr.reread_regions",
        "label": "Second OCR pass on answers",
        "type": "bool",
        "group": "OCR",
    },
    {
        "key": "tracing",
        "label": "Send traces to",
        "type": "select",
        "options": [],  # filled per request from configs/tracing-*.yaml
        "group": "Tracing",
        "help": "Export OpenTelemetry spans for this run (destinations: configs/tracing-*.yaml).",
    },
]
_TUNABLE_KEYS = {t["key"] for t in TUNABLES} - {"tracing"}


def _nest(dotted: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in dotted.items():
        if key not in _TUNABLE_KEYS:
            raise HTTPException(400, f"{key!r} cannot be set from the app")
        node = out
        *parents, leaf = key.split(".")
        for part in parents:
            node = node.setdefault(part, {})
        node[leaf] = value
    return out


def _get(settings: Settings, dotted: str) -> Any:
    node: Any = settings
    for part in dotted.split("."):
        node = getattr(node, part)
    return node


class DatasetMeta(BaseModel):
    """A dataset to create or the new state of one being edited."""

    file: str | None = None  # create only: "my-set" or "my-set.yaml"; from the name if omitted
    name: str
    description: str = ""
    critical_fields: list[str] | None = None  # None on create: the default dataset's
    cases: list[str] = []  # case ids from GET /api/datasets/cases


class DatasetBody(BaseModel):
    document: dict[str, Any]
    suite: str | None = None  # which dataset to add the case to; None: the default
    case_id: str | None = None
    description: str = ""
    run_id: str | None = None


def validation_report(document: dict[str, Any]) -> dict[str, Any]:
    errors = [
        {"path": i.path or "$", "message": i.message, "source": "json-schema"}
        for i in validate_document(document)
    ]
    try:
        BareTrustApplication.model_validate(document)
    except ValidationError as exc:
        for err in exc.errors():
            path = ".".join(str(p) for p in err["loc"]) or "$"
            errors.append({"path": path, "message": err["msg"], "source": "pydantic"})
    return {"valid": not errors, "errors": errors}


def create_app(
    root: Path | None = None, *, job_workers: int | None = None, max_queued: int | None = None
) -> FastAPI:
    root = (root or project_root()).resolve()
    uploads = root / ".cache" / "uploads"
    store = RunStore()
    # Extractions submitted as jobs: AGX_JOB_WORKERS run at once, at most AGX_JOB_QUEUE wait.
    jobs = JobQueue(
        workers=job_workers or int(os.environ.get("AGX_JOB_WORKERS", "2")),
        max_queued=max_queued or int(os.environ.get("AGX_JOB_QUEUE", "50")),
    )

    # Folders are read from the environment on every use, so changing one on the Settings page
    # takes effect at once. Relative paths are relative to the project root.
    def where(name: str, default: str) -> Path:
        raw = os.environ.get(name)
        path = Path(raw).expanduser() if raw else Path(default)
        return (path if path.is_absolute() else root / path).resolve()

    def data_dir() -> Path:
        return where("AGX_DATA_DIR", "data")

    def configs_dir() -> Path:
        return where("AGX_CONFIGS_DIR", "configs")

    def suite_path() -> Path:
        return where("AGX_SUITE", "evals/suite.yaml")

    def reports_dir() -> Path:
        return where("AGX_REPORTS_DIR", "evals/reports")

    def baselines_dir() -> Path:
        return suite_path().parent / "baselines"

    dotenv = root / ".env"
    load_dotenv(dotenv)

    app = FastAPI(
        title="Agentic Extractor",
        version=__version__,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
    )

    # ------------------------------------------------------------------ helpers
    def settings_for(
        profile: str | None,
        strategy: str | None,
        model: str | None = None,
        tunables: dict[str, Any] | None = None,
    ) -> Settings:
        path = None
        if profile:
            path = (configs_dir() / profile).resolve()
            if path.parent != configs_dir().resolve() or not path.exists():
                raise HTTPException(400, f"unknown profile {profile!r}")
        tunables = dict(tunables or {})
        destination = tunables.pop("tracing", None)
        overrides = _nest({k: v for k, v in tunables.items() if v not in (None, "")})
        if destination and destination != "off":
            # Take the tracing section of a tracing-*.yaml profile, switched on.
            source = (configs_dir() / str(destination)).resolve()
            if source.parent != configs_dir().resolve() or not source.name.startswith("tracing-"):
                raise HTTPException(400, f"unknown tracing destination {destination!r}")
            loaded = yaml.safe_load(source.read_text(encoding="utf-8")) or {}
            overrides["tracing"] = {**loaded.get("tracing", {}), "enabled": True}
        if strategy:
            overrides.setdefault("pipeline", {})["strategy"] = strategy
        if model:
            overrides.setdefault("vlm", {})["model"] = model
        try:
            settings = load_settings(path, overrides)
        except ValidationError as exc:
            raise HTTPException(422, str(exc)) from exc
        # Relative cache dirs belong to the project, not to wherever the server was started.
        for section in (settings.ocr, settings.vlm):
            if section.cache_dir and not Path(section.cache_dir).is_absolute():
                section.cache_dir = str(root / section.cache_dir)
        if not Path(settings.vlm.handoff_dir).expanduser().is_absolute():
            settings.vlm.handoff_dir = str(root / settings.vlm.handoff_dir)
        return settings

    # Datasets: every suite file (*.yaml) in the folder of $AGX_SUITE. The $AGX_SUITE file is
    # the default; the others are chosen by file name. Files that are not suites are skipped.
    def datasets() -> dict[str, tuple[Path, Suite]]:
        default = suite_path()
        found: dict[str, tuple[Path, Suite]] = {}
        files = sorted({default, *default.parent.glob("*.yaml"), *default.parent.glob("*.yml")})
        for path in sorted(files, key=lambda f: (f != default, f.name)):
            try:
                found[path.name] = (path, Suite.load(path))
            except (OSError, ValueError, TypeError, yaml.YAMLError):
                continue
        return found

    def suite_file(name: str | None) -> Path:
        if not name:
            return suite_path()
        known = datasets()
        if name not in known:
            raise HTTPException(404, f"unknown dataset {name!r}")
        return known[name][0]

    def load_suite(name: str | None = None) -> Suite:
        return Suite.load(suite_file(name))

    def golden_for(pdf: Path) -> dict[str, Any] | None:
        """Ground truth for a PDF from the first dataset that has it (the default first)."""
        digest = hashlib.sha256(pdf.read_bytes()).hexdigest()
        for path, s in datasets().values():
            for case in s.cases:
                if (
                    case.input.exists()
                    and hashlib.sha256(case.input.read_bytes()).hexdigest() == digest
                ):
                    golden: dict[str, Any] = json.loads(case.golden.read_text(encoding="utf-8"))
                    return {
                        "case_id": case.id,
                        "document": golden,
                        "critical_fields": s.critical_fields,
                        "dataset": path.name,
                    }
        return None

    def safe_data_file(name: str) -> Path:
        path = (data_dir() / name).resolve()
        if (
            path.parent != data_dir().resolve()
            or path.suffix.lower() != ".pdf"
            or not path.exists()
        ):
            raise HTTPException(404, f"unknown document {name!r}")
        return path

    def tracing_destinations() -> list[dict[str, str]]:
        out = [{"value": "off", "label": "Nowhere"}]
        for path in sorted(configs_dir().glob("tracing-*.yaml")):
            try:
                name = load_settings(path).profile.name
            except (ValidationError, ValueError):
                continue
            out.append({"value": path.name, "label": name.replace("Tracing to ", "")})
        return out

    def profile_summary(path: Path) -> dict[str, Any]:
        try:
            s = load_settings(path)
        except (ValidationError, ValueError) as exc:
            return {"file": path.name, "name": path.stem, "description": f"invalid: {exc}"}
        return {
            "file": path.name,
            "name": s.profile.name,
            "description": s.profile.description,
            "strategy": s.pipeline.strategy,
            "provider": s.vlm.provider,
            "model": s.vlm.model,
            "tracing": s.tracing.enabled,
            # Whether the profile can run now: "auto" falls back to offline without a key.
            "ready": s.pipeline.strategy in ("rules", "auto") or credentials_available(s.vlm),
            "values": {
                **{t["key"]: _get(s, t["key"]) for t in TUNABLES if t["key"] != "tracing"},
                "tracing": path.name if s.tracing.enabled else "off",
            },
        }

    # ------------------------------------------------------------------ meta
    @app.get("/api/meta")
    def meta() -> dict[str, Any]:
        defaults = load_settings()
        template = load_template(defaults.pipeline.template)
        return {
            "version": __version__,
            "strategies": ["auto", "rules", "vlm", "hybrid"],
            "profiles": [profile_summary(p) for p in sorted(configs_dir().glob("*.yaml"))],
            "tunables": [
                {**t, "options": tracing_destinations()} if t["key"] == "tracing" else t
                for t in TUNABLES
            ],
            "tracing": {
                "enabled": defaults.tracing.enabled,
                "endpoint": defaults.tracing.endpoint,
            },
            "samples": sorted(p.name for p in data_dir().glob("*.pdf")),
            "vlm": {
                "provider": defaults.vlm.provider,
                "model": defaults.vlm.model,
                "credentials": credentials_available(defaults.vlm),
            },
            "template": {
                "id": template.id,
                "name": template.name,
                "sections": [{"key": s.key, "title": s.title} for s in template.sections],
                "fields": sum(len(f.path) for f in template.fields),
            },
        }

    @app.get("/api/profiles/{name}")
    def profile(name: str) -> dict[str, Any]:
        settings = settings_for(name, None)
        return {
            "name": name,
            "settings": settings.model_dump(mode="json"),
            "yaml": (configs_dir() / name).read_text(encoding="utf-8"),
        }

    # ------------------------------------------------------------------ extraction
    def take_input(
        file: UploadFile | None,
        sample: str | None,
        profile: str | None,
        strategy: str | None,
        model: str | None,
        overrides: str | None,
    ) -> tuple[Path, str, Settings]:
        """Check and save the request's PDF and settings, before any work is queued."""
        if file is not None and file.filename:
            data = file.file.read()
            if not data.startswith(b"%PDF"):
                raise HTTPException(400, "the upload is not a PDF")
            uploads.mkdir(parents=True, exist_ok=True)
            name = Path(file.filename).name
            pdf = uploads / f"{hashlib.sha256(data).hexdigest()[:12]}-{name}"
            pdf.write_bytes(data)
        elif sample:
            pdf, name = safe_data_file(sample), sample
        else:
            raise HTTPException(400, "send a PDF `file` or a `sample` name")
        try:
            tunables = json.loads(overrides) if overrides else {}
        except json.JSONDecodeError as exc:
            raise HTTPException(400, "overrides must be a JSON object") from exc
        return pdf, name, settings_for(profile, strategy, model, tunables)

    def run_extraction(
        pdf: Path, name: str, settings: Settings, profile: str | None
    ) -> dict[str, Any]:
        """The pipeline, plus what the web app shows: score against ground truth, page sizes."""
        try:
            result = ExtractionPipeline(settings).run(pdf)
        except Exception as exc:
            raise HTTPException(500, f"extraction failed: {exc}") from exc
        run_id = store.add(result, pdf)
        golden = golden_for(pdf)
        score = None
        if golden:
            cmp = compare_documents(golden["document"], result.document, golden["critical_fields"])
            score = {
                "case_id": golden["case_id"],
                "metrics": cmp.metrics(),
                "fields": [f.to_dict() for f in cmp.fields],
            }
        return {
            "run_id": run_id,
            "filename": name,
            "document": result.document,
            "report": result.report(),
            "validation": validation_report(result.document),
            "pages": [
                {
                    "number": p.number,
                    "width": p.width_px,
                    "height": p.height_px,
                    "text_layer": p.has_text_layer,
                    "sections": [s for s, _, _ in p.section_spans],
                }
                for p in result.state.pages
            ],
            "golden": score,
            "config": {
                "file": profile,
                "name": settings.profile.name,
                "strategy": result.state.strategy,
                "provider": settings.vlm.provider,
                "model": settings.vlm.model,
            },
        }

    @app.post("/api/extract")
    def extract(
        file: Annotated[UploadFile | None, File()] = None,
        sample: Annotated[str | None, Form()] = None,
        profile: Annotated[str | None, Form()] = None,
        strategy: Annotated[str | None, Form()] = None,
        model: Annotated[str | None, Form()] = None,
        overrides: Annotated[str | None, Form()] = None,  # JSON object of tunables
    ) -> dict[str, Any]:
        """Synchronous: fine for digital PDFs and scripts. Scanned PDFs take about 90 s, so
        clients behind a proxy with a shorter timeout should use /api/jobs."""
        pdf, name, settings = take_input(file, sample, profile, strategy, model, overrides)
        return run_extraction(pdf, name, settings, profile)

    @app.post("/api/jobs", status_code=202)
    def submit_job(
        request: Request,
        file: Annotated[UploadFile | None, File()] = None,
        sample: Annotated[str | None, Form()] = None,
        profile: Annotated[str | None, Form()] = None,
        strategy: Annotated[str | None, Form()] = None,
        model: Annotated[str | None, Form()] = None,
        overrides: Annotated[str | None, Form()] = None,
    ) -> Any:
        """Queue an extraction and return at once; poll the status URL for the result."""
        pdf, name, settings = take_input(file, sample, profile, strategy, model, overrides)
        try:
            job = jobs.submit(
                lambda: run_extraction(pdf, name, settings, profile),
                {"filename": name, "profile": profile},
            )
        except QueueFull as exc:
            return JSONResponse(
                {"detail": f"busy: {exc}; retry shortly"},
                status_code=429,
                headers={"Retry-After": "30"},
            )
        return {
            **job.summary(jobs.position(job)),
            "status_url": str(request.url_for("job_status", job_id=job.id)),
        }

    @app.get("/api/jobs/{job_id}", name="job_status")
    def job_status(job_id: str) -> dict[str, Any]:
        job = jobs.get(job_id)
        if job is None:
            raise HTTPException(404, f"unknown or expired job {job_id!r}")
        out = job.summary(jobs.position(job))
        if job.status == "done":
            out["result"] = job.result
        return out

    @app.get("/api/jobs")
    def job_list() -> dict[str, Any]:
        return {"stats": jobs.stats(), "jobs": [j.summary(jobs.position(j)) for j in jobs.recent()]}

    @lru_cache(maxsize=32)
    def render_for_viewer(path: str, mtime: float, number: int) -> bytes:
        """A page as the Playground viewer shows it: about 1,600 px on the long side."""
        with pymupdf.open(path) as doc:
            pix = doc[number - 1].get_pixmap(dpi=140)
            return bytes(pix.tobytes("png"))

    @app.get("/api/runs/{run_id}/pages/{number}")
    def run_page(run_id: str, number: int) -> Response:
        pages, pdf = store.get(run_id)
        if not 1 <= number <= pages:
            raise HTTPException(404, "no such page")
        png = render_for_viewer(str(pdf), pdf.stat().st_mtime, number)
        return Response(
            png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"}
        )

    @app.post("/api/validate")
    def validate(body: ValidateBody) -> dict[str, Any]:
        return validation_report(body.document)

    # ------------------------------------------------------------------ dataset
    @lru_cache(maxsize=64)
    def render(path: str, mtime: float, number: int) -> bytes:
        with pymupdf.open(path) as doc:
            if not 1 <= number <= doc.page_count:
                raise HTTPException(404, "no such page")
            pix = doc[number - 1].get_pixmap(dpi=110)
            return bytes(pix.tobytes("png"))

    @app.get("/api/documents/{name}/pages/{number}")
    def document_page(name: str, number: int) -> Response:
        path = safe_data_file(name)
        return Response(render(str(path), path.stat().st_mtime, number), media_type="image/png")

    @lru_cache(maxsize=256)
    def case_stats(golden: str, golden_mtime: float, pdf: str, pdf_mtime: float) -> tuple[int, int]:
        """(pages, labelled fields) of a case; cached until either file changes."""
        fields = 0
        if golden_mtime:
            doc = json.loads(Path(golden).read_text(encoding="utf-8"))
            fields = sum(1 for _, v in flatten(doc) if v is not None)
        pages = 0
        if pdf_mtime:
            with pymupdf.open(pdf) as d:
                pages = d.page_count
        return pages, fields

    def stats(case: Any) -> tuple[int, int]:
        def mtime(f: Path) -> float:
            return f.stat().st_mtime if f.exists() else 0.0

        return case_stats(str(case.golden), mtime(case.golden), str(case.input), mtime(case.input))

    def dataset_summary(name: str, path: Path, s: Suite) -> dict[str, Any]:
        per_case = [stats(c) for c in s.cases]
        return {
            "file": name,
            "name": s.name,
            "description": s.description,
            "cases": len(s.cases),
            "pages": sum(p for p, _ in per_case),
            "fields": sum(f for _, f in per_case),
            "critical_fields": len(s.critical_fields),
            "default": path == suite_path(),
            "modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds"),
        }

    @app.get("/api/datasets")
    def dataset_list() -> list[dict[str, Any]]:
        return [dataset_summary(name, path, s) for name, (path, s) in datasets().items()]

    def case_pool() -> dict[str, dict[str, Any]]:
        """Every case in any dataset, by id; the first dataset (the default) wins a clash."""
        pool: dict[str, dict[str, Any]] = {}
        for name, (path, s) in datasets().items():
            raw = {str(c.get("id")): c for c in raw_cases(path)}
            for case in s.cases:
                if case.id in pool:
                    pool[case.id]["datasets"].append(name)
                    continue
                pages, fields = stats(case)
                pool[case.id] = {
                    "id": case.id,
                    "description": case.description,
                    "input": case.input.name,
                    "tags": case.tags,
                    "pages": pages,
                    "fields": fields,
                    "datasets": [name],
                    "entry": raw[case.id],  # as written, paths relative to the suite folder
                }
        return pool

    @app.get("/api/datasets/cases")
    def dataset_cases() -> list[dict[str, Any]]:
        return [{k: v for k, v in c.items() if k != "entry"} for c in case_pool().values()]

    def entries_for(ids: list[str]) -> list[dict[str, Any]]:
        pool = case_pool()
        unknown = [i for i in ids if i not in pool]
        if unknown:
            raise HTTPException(400, f"unknown case(s): {', '.join(unknown)}")
        return [pool[i]["entry"] for i in ids]

    @app.post("/api/datasets", status_code=201)
    def dataset_create(body: DatasetMeta) -> dict[str, Any]:
        if not body.name.strip():
            raise HTTPException(400, "a dataset needs a name")
        stem = (body.file or body.name).strip().lower().removesuffix(".yaml")
        stem = re.sub(r"[^a-z0-9]+", "-", stem).strip("-")
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,47}", stem):
            raise HTTPException(400, "file name must be letters, digits and '-'")
        path = suite_path().parent / f"{stem}.yaml"
        if path.exists():
            raise HTTPException(409, f"{path.name} already exists")
        critical = body.critical_fields
        if critical is None:
            critical = Suite.load(suite_path()).critical_fields
        try:
            new_suite(
                path, body.name.strip(), body.description.strip(), critical, entries_for(body.cases)
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return dataset_summary(path.name, path, Suite.load(path))

    @app.put("/api/datasets/{file}")
    def dataset_edit(file: str, body: DatasetMeta) -> dict[str, Any]:
        path = suite_file(file)
        if not body.name.strip():
            raise HTTPException(400, "a dataset needs a name")
        current = [c.id for c in Suite.load(path).cases]
        add_ids = [i for i in body.cases if i not in current]
        try:
            edit_suite(
                path,
                name=body.name.strip(),
                description=body.description.strip(),
                critical_fields=body.critical_fields,
                remove=[i for i in current if i not in body.cases],
                add=entries_for(add_ids),
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return dataset_summary(path.name, path, Suite.load(path))

    @app.delete("/api/datasets/{file}")
    def dataset_delete(file: str) -> dict[str, Any]:
        """Delete the suite file only; its PDFs and golden files stay (others may use them)."""
        path = suite_file(file)
        if path == suite_path():
            raise HTTPException(400, "the default dataset cannot be deleted")
        path.unlink()
        return {"deleted": path.name}

    @app.get("/api/dataset")
    def dataset(suite: str | None = None) -> dict[str, Any]:
        path = suite_file(suite)
        s = Suite.load(path)
        cases = []
        for case in s.cases:
            golden = (
                json.loads(case.golden.read_text(encoding="utf-8")) if case.golden.exists() else {}
            )
            leaves = [p for p, v in flatten(golden) if v is not None]
            pages = 0
            if case.input.exists():
                with pymupdf.open(case.input) as doc:
                    pages = doc.page_count
            cases.append(
                {
                    "id": case.id,
                    "description": case.description,
                    "tags": case.tags,
                    "input": case.input.name,
                    "golden": case.golden.name,
                    "pages": pages,
                    "fields": len(leaves),
                    "sections": [k for k, v in golden.items() if v],
                    "thresholds": {k: v.model_dump() for k, v in case.thresholds.items()},
                }
            )
        return {
            "file": path.name,
            "name": s.name,
            "description": s.description,
            "critical_fields": s.critical_fields,
            "cases": cases,
        }

    @app.get("/api/dataset/{case_id}")
    def dataset_case(case_id: str, suite: str | None = None) -> dict[str, Any]:
        case = next((c for c in load_suite(suite).cases if c.id == case_id), None)
        if case is None:
            raise HTTPException(404, f"unknown case {case_id!r}")
        notes_file = case.golden.with_name(
            case.golden.name.replace(".golden.json", ".annotations.yaml")
        )
        annotations = (
            yaml.safe_load(notes_file.read_text(encoding="utf-8")) if notes_file.exists() else {}
        )
        return {
            "id": case.id,
            "description": case.description,
            "input": case.input.name,
            "document": json.loads(case.golden.read_text(encoding="utf-8")),
            "annotations": annotations or {},
        }

    @app.put("/api/dataset/{case_id}")
    def update_case(case_id: str, body: DatasetBody) -> dict[str, Any]:
        case = next((c for c in load_suite(body.suite).cases if c.id == case_id), None)
        if case is None:
            raise HTTPException(404, f"unknown case {case_id!r}")
        report = validation_report(body.document)
        if not report["valid"]:
            raise HTTPException(422, report)
        case.golden.write_text(json.dumps(body.document, indent=2) + "\n", encoding="utf-8")
        return {"saved": case.golden.name}

    @app.post("/api/dataset")
    def add_case(body: DatasetBody) -> dict[str, Any]:
        if not body.case_id or not body.run_id:
            raise HTTPException(400, "case_id and run_id are required")
        report = validation_report(body.document)
        if not report["valid"]:
            raise HTTPException(422, report)
        _, pdf = store.get(body.run_id)
        target = data_dir() / pdf.name.split("-", 1)[-1] if pdf.parent != data_dir() else pdf
        if not target.exists():
            shutil.copyfile(pdf, target)
        golden_rel = f"golden/{body.case_id}.golden.json"
        target_suite = suite_file(body.suite)
        if (target_suite.parent / golden_rel).exists():
            raise HTTPException(409, f"{golden_rel} already exists")
        try:
            append_case(
                target_suite,
                body.case_id,
                body.description or "Added from the web app",
                f"../data/{target.name}",
                golden_rel,
            )
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        (target_suite.parent / golden_rel).write_text(
            json.dumps(body.document, indent=2) + "\n", encoding="utf-8"
        )
        return {
            "case_id": body.case_id,
            "golden": golden_rel,
            "input": target.name,
            "dataset": target_suite.name,
        }

    # ------------------------------------------------------------------ evaluation
    @app.post("/api/eval")
    def evaluate(body: EvalBody) -> dict[str, Any]:
        settings = settings_for(body.profile, body.strategy, body.model, body.overrides)
        name = f"app-{datetime.now():%Y%m%d-%H%M%S}-{Path(body.profile or 'default').stem}"
        # Per-case extraction reports (boxes, checks, unread areas) for the Runs page viewer.
        dataset_file = suite_file(body.suite)
        result = run_suite(
            Suite.load(dataset_file),
            settings,
            case_ids=body.cases or None,
            outputs_dir=reports_dir() / name / "outputs",
        )
        result.config.update(
            {
                "file": body.profile,
                "overrides": {k: v for k, v in body.overrides.items() if v not in (None, "")},
                "label": body.label,
                "dataset": dataset_file.name,
            }
        )
        write_reports(result, reports_dir() / name)
        return {"name": name, **result.to_dict()}

    @app.get("/api/eval/runs")
    def eval_runs() -> list[dict[str, Any]]:
        files = list(reports_dir().glob("*/eval_results.json")) + list(
            baselines_dir().glob("*.json")
        )
        runs = []
        for path in files:
            data = json.loads(path.read_text(encoding="utf-8"))
            name = path.parent.name if path.name == "eval_results.json" else f"baseline:{path.stem}"
            cases = data["cases"]
            costs = [(c.get("ops") or {}).get("cost", {}).get("usd") for c in cases]
            runs.append(
                {
                    "name": name,
                    "strategy": data["strategy"],
                    "suite": data.get("suite"),
                    "config": data.get("config") or {},
                    "passed": data["passed"],
                    "elapsed_s": round(sum(c.get("elapsed_s") or 0 for c in cases), 2),
                    "usd": None if any(c is None for c in costs) else round(sum(costs), 4),
                    "usd_estimated": any(
                        (c.get("ops") or {}).get("cost", {}).get("estimated") for c in cases
                    ),
                    "created": datetime.fromtimestamp(path.stat().st_mtime).isoformat(
                        timespec="seconds"
                    ),
                    "cases": [
                        {
                            "id": c["id"],
                            "f1": c["metrics"]["f1"],
                            "critical_accuracy": c["metrics"]["critical_accuracy"],
                            "elapsed_s": c.get("elapsed_s"),
                            "usd": (c.get("ops") or {}).get("cost", {}).get("usd"),
                            "silent_errors": (c.get("review_quality") or {}).get("silent_errors"),
                            "trace_url": (c.get("trace") or {}).get("url"),
                            "straight_through": (c.get("ops") or {})
                            .get("review", {})
                            .get("straight_through_rate"),
                            "errors": (c.get("review_quality") or {}).get("errors"),
                            "errors_flagged": (c.get("review_quality") or {}).get("errors_flagged"),
                        }
                        for c in data["cases"]
                    ],
                }
            )
        return sorted(runs, key=lambda r: r["created"], reverse=True)

    @app.get("/api/eval/runs/{name}")
    def eval_run(name: str) -> dict[str, Any]:
        if name.startswith("baseline:"):
            base = baselines_dir().resolve()
            path = base / f"{name.split(':', 1)[1]}.json"
        else:
            base = reports_dir().resolve()
            path = base / name / "eval_results.json"
        path = path.resolve()
        if base not in path.parents or not path.exists():
            raise HTTPException(404, f"unknown run {name!r}")
        data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
        return {"name": name, **data}

    @app.get("/api/eval/runs/{name}/cases/{case_id}")
    def eval_run_case(name: str, case_id: str) -> dict[str, Any]:
        """The extraction report a run kept for one case, with the page sizes to draw it on."""
        run_dir = (reports_dir() / name).resolve()
        path = (run_dir / "outputs" / f"{case_id}.report.json").resolve()
        if reports_dir().resolve() not in run_dir.parents or path.parent != run_dir / "outputs":
            raise HTTPException(404, f"unknown case {case_id!r}")
        if not path.exists():
            raise HTTPException(404, "this run did not keep per-case reports")
        report: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
        pdf = safe_data_file(report["source"])
        with pymupdf.open(pdf) as doc:
            pages = [
                {
                    "number": i + 1,
                    "width": page.rect.width,
                    "height": page.rect.height,
                    "text_layer": bool(page.get_text().strip()),
                    "sections": [],
                }
                for i, page in enumerate(doc)
            ]
        return {"input": pdf.name, "report": report, "pages": pages}

    # ------------------------------------------------------------------ environment
    def env_editable(request: Request) -> bool:
        forced = os.environ.get("AGX_ENV_EDIT")
        if forced in {"0", "1"}:
            return forced == "1"
        host = request.client.host if request.client else ""
        return host in {"127.0.0.1", "::1", "localhost"}

    @app.get("/api/env")
    def env_list(request: Request) -> dict[str, Any]:
        return {
            "editable": env_editable(request),
            "dotenv": dotenv.name,
            "root": str(root),
            "vars": describe(dotenv, root),
        }

    @app.put("/api/env/{name}")
    def env_set(name: str, body: EnvBody, request: Request) -> dict[str, Any]:
        if not env_editable(request):
            raise HTTPException(403, "the environment can only be changed from this machine")
        if body.value and (problem := check_path(root, name, body.value)):
            raise HTTPException(400, problem)
        try:
            write(dotenv, name, body.value or None, persist=body.persist)
        except KeyError as exc:
            raise HTTPException(400, f"{name} cannot be set from the app") from exc
        return env_list(request)

    # ------------------------------------------------------------------ web app
    if STATIC_DIR.is_dir() and (STATIC_DIR / "index.html").exists():
        app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str) -> FileResponse:
            if path.startswith("api/"):
                raise HTTPException(404, "unknown API route")
            candidate = (STATIC_DIR / path).resolve()
            if path and candidate.is_file() and STATIC_DIR.resolve() in candidate.parents:
                return FileResponse(candidate)
            # Always revalidate the shell so a rebuilt bundle (hashed asset names) is picked up.
            return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-cache"})

    return app
