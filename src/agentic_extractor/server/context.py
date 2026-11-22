"""What every route needs: the project's folders, settings, datasets and in-memory stores.

One :class:`AppContext` is created per app and kept on ``app.state``; routes receive it with
``ctx: Ctx`` (a FastAPI dependency). Folders are read from the environment on every use, so
changing one on the Settings page takes effect at once; relative paths are relative to the
project root, and the defaults are those of :data:`agentic_extractor.server.env.PATH_VARS`.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

import yaml
from fastapi import Depends, HTTPException, Request

from agentic_extractor.config import Settings
from agentic_extractor.evaluation import Suite
from agentic_extractor.folders import resolve_paths
from agentic_extractor.forms import FormContract, form_contract, load_template
from agentic_extractor.loading import ENV_CONFIG_FILE, load_settings
from agentic_extractor.mistakes import USER_MISTAKES, http_status, one_line
from agentic_extractor.pipeline import ExtractionResult
from agentic_extractor.registries import check_settings
from agentic_extractor.server.env import EnvStore, path_from_env, resolve
from agentic_extractor.server.jobs import JobQueue
from agentic_extractor.server.limits import Limits
from agentic_extractor.server.pages import PageCache
from agentic_extractor.server.tunables import nest_tunables


@dataclass(frozen=True)
class Run:
    pages: int
    pdf: Path
    template: str  # the form it was read as (a run saved as a case is checked against it)


class RunStore:
    """Recent Playground runs: the PDF each came from, its page count and its form, so page
    images can be rendered again and a run saved as a case. As many are kept as finished jobs
    (``AGX_JOBS_KEEP``), so a job's result never outlives its run. Page images themselves are
    not kept (about 12 MB a page at 200 dpi): an entry is a few hundred bytes."""

    def __init__(self, limit: int = 200) -> None:
        self.limit = limit
        self._runs: OrderedDict[str, Run] = OrderedDict()
        self._lock = threading.Lock()  # job threads add runs while request threads read them

    def add(self, result: ExtractionResult, pdf: Path) -> str:
        run_id = uuid.uuid4().hex[:12]
        with self._lock:
            self._runs[run_id] = Run(len(result.state.pages), pdf, result.state.template.id)
            while len(self._runs) > self.limit:
                self._runs.popitem(last=False)
        return run_id

    def get(self, run_id: str) -> Run:
        with self._lock:
            found = self._runs.get(run_id)
        if found is None:
            raise HTTPException(404, "run expired or unknown - run the extraction again")
        return found


def user_mistake(exc: Exception) -> HTTPException:
    """A user's mistake (``mistakes.USER_MISTAKES``) as the API answers it: 400 or 422, one line."""
    return HTTPException(http_status(exc), one_line(exc))


@dataclass
class AppContext:
    root: Path
    jobs: JobQueue
    runs: RunStore = field(default_factory=RunStore)
    limits: Limits = field(default_factory=Limits)  # read once at start-up (server/limits.py)
    pages: PageCache = field(default_factory=lambda: PageCache(Limits().page_cache_mb * 2**20))
    # The server's variables, from the environment when it started (server/env.py).
    env: EnvStore = field(default_factory=lambda: EnvStore(dict(os.environ)))

    # ------------------------------------------------------------------ folders
    @property
    def dotenv(self) -> Path:
        return self.root / ".env"

    @property
    def uploads_dir(self) -> Path:
        return self.root / ".cache" / "uploads"

    def data_dir(self) -> Path:
        return path_from_env(self.root, "AGX_DATA_DIR", self.env)

    def configs_dir(self) -> Path:
        return path_from_env(self.root, "AGX_CONFIGS_DIR", self.env)

    def suite_path(self) -> Path:
        return path_from_env(self.root, "AGX_SUITE", self.env)

    def reports_dir(self) -> Path:
        return path_from_env(self.root, "AGX_REPORTS_DIR", self.env)

    def baselines_dir(self) -> Path:
        return self.suite_path().parent / "baselines"

    def data_file(self, name: str) -> Path:
        """A PDF by name: one in the data folder, else one a dataset's case reads (a case may
        keep its PDF in a subfolder, as the held-out set does); 404 for anything else."""
        data_dir = self.data_dir()
        path = (data_dir / name).resolve()
        if path.parent == data_dir.resolve() and path.suffix.lower() == ".pdf" and path.exists():
            return path
        found = self.case_pdfs().get(name)
        if found is None:
            raise HTTPException(404, f"unknown document {name!r}")
        return found

    def case_pdfs(self) -> dict[str, Path]:
        """Every PDF a dataset's case reads, by file name (the first dataset to name it wins)."""
        found: dict[str, Path] = {}
        for _, suite in self.datasets().values():
            for case in suite.cases:
                pdf = case.input.resolve()
                if pdf.suffix.lower() == ".pdf" and pdf.is_file():
                    found.setdefault(pdf.name, pdf)
        return found

    def case_pdf(self, dataset_file: str, case_id: str) -> Path | None:
        """The PDF of case ``case_id`` in dataset ``dataset_file``, if both still exist."""
        known = self.datasets().get(dataset_file)
        case = next((c for c in known[1].cases if c.id == case_id), None) if known else None
        return case.input.resolve() if case is not None and case.input.is_file() else None

    def config_file(self, name: str, *, prefix: str = "") -> Path | None:
        """A YAML file in the configs folder (starting with ``prefix``), or None if it is not."""
        configs = self.configs_dir().resolve()
        path = (configs / name).resolve()
        if path.parent != configs or not path.name.startswith(prefix) or not path.exists():
            return None
        return path

    # ------------------------------------------------------------------ settings
    def form(self, dataset_file: str | None = None) -> FormContract:
        """The output contract of a dataset's form (its ``template:``), else of the default
        profile's form."""
        template = self.load_suite(dataset_file).template if dataset_file else None
        name = template or self.settings_for(None, None).pipeline.template
        try:
            return form_contract(load_template(name).id)
        except USER_MISTAKES as exc:  # a dataset naming a form that is not installed
            raise user_mistake(exc) from exc

    def settings_for(
        self,
        profile: str | None,
        strategy: str | None,
        model: str | None = None,
        tunables: dict[str, Any] | None = None,
    ) -> Settings:
        """A profile from the configs folder, with the web app's controls applied on top."""
        path = None
        if profile and (path := self.config_file(profile)) is None:
            raise HTTPException(400, f"unknown profile {profile!r}")
        if path is None and (default := self.env.get(ENV_CONFIG_FILE)):
            # The default profile is a path like every other folder setting here: relative to
            # the project root, whatever folder the server was started from.
            path = resolve(self.root, default)
        tunables = dict(tunables or {})
        destination = tunables.pop("tracing", None)
        overrides = nest_tunables({k: v for k, v in tunables.items() if v not in (None, "")})
        if destination and destination != "off":
            overrides["tracing"] = self._tracing_section(str(destination))
        if strategy:
            overrides.setdefault("pipeline", {})["strategy"] = strategy
        if model:
            overrides.setdefault("vlm", {})["model"] = model
        try:  # a refused setting (422), a profile that is not a mapping, a missing AGX_CONFIG
            settings = load_settings(path, overrides, environ=self.env.snapshot())
        except USER_MISTAKES as exc:
            raise user_mistake(exc) from exc
        return resolve_paths(check_settings(settings), self.root)

    def _tracing_section(self, destination: str) -> dict[str, Any]:
        """The tracing section of a tracing-*.yaml profile, switched on."""
        source = self.config_file(destination, prefix="tracing-")
        if source is None:
            raise HTTPException(400, f"unknown tracing destination {destination!r}")
        loaded = yaml.safe_load(source.read_text(encoding="utf-8")) or {}
        return {**loaded.get("tracing", {}), "enabled": True}

    # ------------------------------------------------------------------ datasets
    def datasets(self) -> dict[str, tuple[Path, Suite]]:
        """Every suite file (*.yaml) in the folder of $AGX_SUITE, by file name, the default
        ($AGX_SUITE) first. Files that are not suites are skipped."""
        default = self.suite_path()
        found: dict[str, tuple[Path, Suite]] = {}
        files = sorted({default, *default.parent.glob("*.yaml"), *default.parent.glob("*.yml")})
        for path in sorted(files, key=lambda f: (f != default, f.name)):
            try:
                found[path.name] = (path, Suite.cached(path))
            except (OSError, ValueError, TypeError, yaml.YAMLError):
                continue
        return found

    def suite_file(self, name: str | None) -> Path:
        """A dataset by file name (None: the default); 404 if there is no such dataset."""
        if not name:
            return self.suite_path()
        known = self.datasets()
        if name not in known:
            raise HTTPException(404, f"unknown dataset {name!r}")
        return known[name][0]

    def load_suite(self, name: str | None = None) -> Suite:
        return Suite.load(self.suite_file(name))

    def golden_for(self, pdf: Path) -> dict[str, Any] | None:
        """Ground truth for a PDF, matched by content, from the first dataset that has it."""
        digest = _sha256(pdf)
        for path, suite in self.datasets().values():
            for case in suite.cases:
                if case.input.exists() and _sha256(case.input) == digest:
                    golden: dict[str, Any] = json.loads(case.golden.read_text(encoding="utf-8"))
                    return {
                        "case_id": case.id,
                        "document": golden,
                        "critical_fields": suite.critical_for(self.form(path.name)),
                        "dataset": path.name,
                    }
        return None


def _sha256(path: Path) -> str:
    stat = path.stat()
    return _sha256_of(str(path), stat.st_mtime_ns, stat.st_size)


@lru_cache(maxsize=256)
def _sha256_of(path: str, mtime_ns: int, size: int) -> str:
    """A file's hash, computed once per version of the file (its time and size are the key)."""
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def get_context(request: Request) -> AppContext:
    context: AppContext = request.app.state.context
    return context


Ctx = Annotated[AppContext, Depends(get_context)]
