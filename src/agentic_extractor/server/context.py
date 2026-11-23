"""What every route needs: the project's folders, settings, datasets and in-memory stores.

One :class:`AppContext` is created per app and kept on ``app.state``; routes receive it with
``ctx: Ctx`` (a FastAPI dependency). Folders are read from the environment on every use, so
changing one on the Settings page takes effect at once; relative paths are relative to the
project root, and the defaults are those of :data:`agentic_extractor.server.env.PATH_VARS`.
"""

from __future__ import annotations

import os
import threading
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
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
from agentic_extractor.server.dataset_index import DatasetIndex
from agentic_extractor.server.env import EnvStore, path_from_env, resolve
from agentic_extractor.server.jobs import JobQueue
from agentic_extractor.server.limits import Limits
from agentic_extractor.server.pages import PageCache
from agentic_extractor.server.tunables import nest_tunables
from agentic_extractor.server.uploads import UploadStore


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
    # _default_template's (key, template), replaced whole when the key changes.
    _template: tuple[Any, str] | None = field(default=None, repr=False)
    # The uploaded PDFs (server/uploads.py): one store per app, made with it (not lazily, which
    # two request threads could do at once), so its pruning is throttled across requests.
    uploads: UploadStore = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self.uploads = UploadStore(self.uploads_dir, self.limits.upload_keep_days)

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
        found = self.index.case_pdfs().get(name)
        if found is None:
            raise HTTPException(404, f"unknown document {name!r}")
        return found

    def config_file(self, name: str, *, prefix: str = "") -> Path | None:
        """A YAML file in the configs folder (starting with ``prefix``), or None if it is not."""
        configs = self.configs_dir().resolve()
        path = (configs / name).resolve()
        if path.parent != configs or not path.name.startswith(prefix) or not path.exists():
            return None
        return path

    @property
    def index(self) -> DatasetIndex:
        """The datasets in the folder of ``$AGX_SUITE`` (server/dataset_index.py)."""
        return DatasetIndex(self.suite_path(), self.form)

    # ------------------------------------------------------------------ settings
    def form(self, dataset_file: str | None = None) -> FormContract:
        """The output contract of a dataset's form (its ``template:``), else of the default
        profile's form."""
        template = (
            Suite.cached(self.index.suite_file(dataset_file)).template if dataset_file else None
        )
        name = template or self._default_template()
        try:
            return form_contract(load_template(name).id)
        except USER_MISTAKES as exc:  # a dataset naming a form that is not installed
            raise user_mistake(exc) from exc

    def _default_template(self) -> str:
        """The default profile's ``pipeline.template``, loaded once per version of what decides
        it (the server's variables and the profile file's modification time)."""
        named = self.env.get(ENV_CONFIG_FILE)
        path = resolve(self.root, named) if named else None
        stamp = path.stat().st_mtime_ns if path is not None and path.is_file() else None
        key = (tuple(sorted(self.env.snapshot().items())), stamp)
        cached = self._template  # read once: another request may replace it meanwhile
        if cached is None or cached[0] != key:
            cached = (key, self.settings_for(None, None).pipeline.template)
            self._template = cached  # one assignment: never seen half made
        return cached[1]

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


def get_context(request: Request) -> AppContext:
    context: AppContext = request.app.state.context
    return context


Ctx = Annotated[AppContext, Depends(get_context)]
