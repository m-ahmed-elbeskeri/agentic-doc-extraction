"""What the web app needs to draw itself: profiles, controls, samples, the template.

GET /api/meta              profiles, samples, strategies, template, tunables, tracing, folders
GET /api/profiles/{name}   one profile's effective settings and its YAML
"""

from __future__ import annotations

import copy
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter

from agentic_extractor import __version__
from agentic_extractor.config import STRATEGIES, RunStrategy, Settings
from agentic_extractor.core.template import FormTemplate
from agentic_extractor.errors import ConfigError, one_line
from agentic_extractor.files import FileVersion, file_version
from agentic_extractor.folders import shown_path
from agentic_extractor.forms import form_contract, load_template
from agentic_extractor.loading import ENV_CONFIG_FILE, load_settings
from agentic_extractor.pipeline import ExtractionPipeline
from agentic_extractor.registries import check_settings
from agentic_extractor.server.context import AppContext, Ctx
from agentic_extractor.server.env import resolve
from agentic_extractor.server.models import Meta, Profile
from agentic_extractor.server.tunables import TRACING, TUNABLES, setting_value, tunables
from agentic_extractor.vlm import credentials_available

router = APIRouter(prefix="/api")

# The recommended profiles: the pipeline picker lists these first in their strategy's group,
# in this order (the most accurate cascade before the cheaper one).
RECOMMENDED_PROFILES = (
    "offline.yaml",
    "hybrid-cascade-opus.yaml",
    "hybrid-cascade.yaml",
    "vlm-claude.yaml",
    "default.yaml",
)

# Settings that only matter when a model is called: the picker hides them for offline profiles.
MODEL_ONLY = frozenset(
    {
        "vlm.model",
        "vlm.provider",
        "vlm.effort",
        "pipeline.review_confidence_threshold",
        "pipeline.max_review_rounds",
    }
)

# "Section C - First individual trustee" -> "First individual trustee"
_TITLE_PREFIX = re.compile(r"^(section\s+[a-z]+\s*[-\u2013]\s*)?(details\s+of\s+)?", re.IGNORECASE)
_GROUP = re.compile(r"\w+(\[\d+\])?")


@router.get("/meta", response_model=Meta)
def meta(ctx: Ctx) -> dict[str, Any]:
    defaults = ctx.settings_for(None, None)  # the default profile, as runs will use it
    template = load_template(defaults.pipeline.template)
    form = form_contract(template.id)
    samples = sorted(p.name for p in ctx.data_dir().glob("*.pdf"))
    return {
        "version": __version__,
        "strategies": list(STRATEGIES),
        "profiles": [
            profile_summary(p, ctx.env.snapshot()) for p in sorted(ctx.configs_dir().glob("*.yaml"))
        ],
        "profile_order": [f for f in RECOMMENDED_PROFILES if (ctx.configs_dir() / f).exists()],
        "default_profile": default_profile(ctx),
        "tunables": [
            {
                **t,
                **({"options": tracing_destinations(ctx)} if t["key"] == TRACING else {}),
                "model_only": t["key"] in MODEL_ONLY,
            }
            for t in tunables()
        ],
        "tracing": {
            "enabled": defaults.tracing.enabled,
            "endpoint": defaults.tracing.endpoint,
        },
        "samples": samples,
        "default_sample": default_sample(ctx, samples),
        "vlm": {
            "provider": defaults.vlm.provider,
            "model": defaults.vlm.model,
            "credentials": credentials_available(defaults.vlm),
        },
        "template": {
            "id": template.id,
            "name": template.name,
            "sections": [{"key": s.key, "title": s.title} for s in template.sections],
            "groups": group_titles(template),
            # The form's words for field names (FormContract.labels and .acronyms): path parts
            # named otherwise than their key ("" leaves the part out), words written in capitals.
            "labels": form.labels,
            "acronyms": list(form.acronyms),
            "fields": sum(len(f.path) for f in template.fields),
        },
        "folders": folders(ctx),
    }


def default_sample(ctx: AppContext, samples: list[str]) -> str | None:
    """The sample the Playground starts on: the first case of the eval suite whose PDF is in
    the data folder (the suite lists the form's main document first), else the first sample."""
    try:
        cases = ctx.index.load_suite().cases
    except (OSError, ValueError):  # no suite, or one that does not load: any sample will do
        cases = []
    data = ctx.data_dir().resolve()
    first = next(
        (c.input.name for c in cases if c.input.parent == data and c.input.name in samples), None
    )
    return first or next(iter(samples), None)


@router.get("/profiles/{name}", response_model=Profile)
def profile(name: str, ctx: Ctx) -> dict[str, Any]:
    settings = ctx.settings_for(name, None)
    return {
        "name": name,
        "settings": settings.model_dump(mode="json"),
        "yaml": (ctx.configs_dir() / name).read_text(encoding="utf-8"),
    }


def load_profile(path: Path, environ: dict[str, str]) -> Settings:
    """A profile's settings, read again only when the file or the variables change:
    ``/api/meta`` reads every profile and tracing destination on each call."""
    try:
        version = file_version(path)
    except OSError:
        return load_settings(path, environ=environ)  # says the file is not there
    found = _loaded(str(path), version, tuple(sorted(environ.items())))
    if isinstance(found, ConfigError):
        raise found.with_traceback(None)
    return found.model_copy(deep=True)


@lru_cache(maxsize=64)
def _loaded(
    path: str, version: FileVersion, environ: tuple[tuple[str, str], ...]
) -> Settings | ConfigError:
    del version  # the key: a changed file is read again
    try:
        return load_settings(Path(path), environ=dict(environ))
    except ConfigError as exc:
        return exc


def profile_summary(path: Path, environ: dict[str, str]) -> dict[str, Any]:
    try:
        s = check_settings(load_profile(path, environ))
    except ConfigError as exc:  # one line, without the values in the file
        return {"file": path.name, "name": path.stem, "description": f"invalid: {one_line(exc)}"}
    return {
        "file": path.name,
        "name": s.profile.name,
        "description": s.profile.description,
        "strategy": s.pipeline.strategy,
        "provider": s.vlm.provider,
        "model": s.vlm.model,
        "tracing": s.tracing.enabled,
        # The agents it runs, from the orchestrator itself (the diagram draws this, so it never
        # disagrees with what runs). An "auto" profile is planned as it would run now.
        "plan": copy.deepcopy(_plan(s)),
        # Whether the profile can run now: "auto" falls back to offline without a key; a
        # cascade needs the escalation model's credentials too.
        "ready": s.pipeline.strategy in ("rules", "auto")
        or all(map(credentials_available, s.model_configs())),
        "values": {
            **{t["key"]: setting_value(s, t["key"]) for t in TUNABLES if t["key"] != TRACING},
            TRACING: tracing_choice(path, s, environ),
        },
    }


def _plan(settings: Settings) -> dict[str, list[dict[str, str]]]:
    """A profile's plan, worked out once per distinct settings and strategy (``/api/meta``
    lists every profile on each call; building the agents each time is wasted work)."""
    pipeline = ExtractionPipeline(settings)
    return _plan_of(settings.model_dump_json(), pipeline.resolve_strategy())


@lru_cache(maxsize=64)
def _plan_of(settings_json: str, strategy: RunStrategy) -> dict[str, list[dict[str, str]]]:
    settings = Settings.model_validate_json(settings_json)
    return ExtractionPipeline(settings).plan(strategy).describe()


def group_titles(template: FormTemplate) -> dict[str, str]:
    """Each output section's name, or each record's for a list ("trustee_details[0]"): the title
    of the template section its first field is read from: its short label ("Trustee 1"), else
    its title without the "Section X - Details of" prefix."""
    out: dict[str, str] = {}
    for spec in template.fields:
        for path in spec.path:
            match = _GROUP.match(path)
            if match and match.group(0) not in out:
                section = template.section(spec.section)
                title = section.label or _TITLE_PREFIX.sub("", section.title) or spec.section
                out[match.group(0)] = title[:1].upper() + title[1:]
    return out


def default_profile(ctx: AppContext) -> str | None:
    """The profile a run uses when none is chosen (``AGX_CONFIG``), by its file name in the
    configs folder; None when it is unset or names a file outside that folder."""
    if not (default := ctx.env.get(ENV_CONFIG_FILE)):
        return None
    path = resolve(ctx.root, default)
    return path.name if ctx.config_file(path.name) == path else None


def folders(ctx: AppContext) -> dict[str, str]:
    """Where the server reads profiles, datasets and runs now, for the paths the app shows and
    writes (``AGX_CONFIG=<configs_dir>/<file>``)."""
    return {
        "configs_dir": shown_path(ctx.configs_dir(), ctx.root),
        "suite_dir": shown_path(ctx.suite_path().parent, ctx.root),
        "reports_dir": shown_path(ctx.reports_dir(), ctx.root),
    }


def tracing_choice(path: Path, settings: Settings, environ: dict[str, str]) -> str:
    """The tracing control's value for a profile: itself when it is a destination
    (``tracing-*.yaml``), the destination it sends to when it traces on its own, else "off"
    ("off" adds no destination; the profile's own tracing section still applies)."""
    if not settings.tracing.enabled:
        return "off"
    if path.name.startswith("tracing-"):
        return path.name
    for destination in sorted(path.parent.glob("tracing-*.yaml")):
        try:
            found = load_profile(destination, environ)
            if found.tracing.endpoint == settings.tracing.endpoint:
                return destination.name
        except ConfigError:
            continue
    return "off"


def tracing_destinations(ctx: AppContext) -> list[dict[str, str]]:
    out = [{"value": "off", "label": "Nowhere"}]
    for path in sorted(ctx.configs_dir().glob("tracing-*.yaml")):
        try:
            name = load_profile(path, ctx.env.snapshot()).profile.name
        except ConfigError:
            continue
        out.append({"value": path.name, "label": name.replace("Tracing to ", "")})
    return out
