"""Environment variables the web app can show and set: provider keys, tracing secrets, folders.

The server reads its variables from an :class:`EnvStore`, taken from the environment when the
app starts (after the project's ``.env``) and changed only by the Settings page, never from
``os.environ`` as it stands later. Only names :func:`env_vars` lists can be read or written
through the API, values are never sent back (only a masked preview), and writes are accepted
from the local machine only unless ``AGX_ENV_EDIT=1``. A value can be kept for this server
process or saved to the project's ``.env`` (git-ignored) as well. Names on :data:`READ_ONLY`
are shown (whether they are set) but never written.
"""

from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any

from agentic_extractor.config import folder_settings
from agentic_extractor.environment import DOTENV_LINE, read_dotenv
from agentic_extractor.files import write_text_atomic
from agentic_extractor.folders import shown_path
from agentic_extractor.vlm import provider_key_vars

# The model providers' keys are not listed here: each provider declares its own
# (``Provider.key_vars``), so a plug-in provider's key can be set on the Settings page too.
OTHER_VARS: list[dict[str, Any]] = [
    {
        "name": "LANGSMITH_API_KEY",
        "group": "Tracing",
        "secret": True,
        "help": "Read by configs/tracing-langsmith.yaml as the x-api-key header.",
    },
    {
        "name": "LANGFUSE_AUTH",
        "group": "Tracing",
        "secret": True,
        "help": "base64 of public_key:secret_key, read by configs/tracing-langfuse.yaml.",
    },
    {
        "name": "AGX_CONFIG",
        "group": "App",
        "secret": False,
        "help": "Config profile used when none is chosen, e.g. configs/hybrid-claude.yaml.",
    },
    {
        "name": "AGX_API_TOKEN",
        "group": "App",
        "secret": True,
        "help": "When set, every API request needs this token (Authorization: Bearer, or the "
        "app's session cookie). Set it where the server starts, not here.",
    },
]
# Where the app reads and writes. Relative paths are relative to the project root; each is read
# again on every request, so a change applies at once.
PATH_VARS: list[dict[str, Any]] = [
    {
        "name": "AGX_DATA_DIR",
        "kind": "dir",
        "default": "data",
        "must_exist": True,
        "help": "Input PDFs the Playground offers as samples and the Dataset pages show.",
    },
    {
        "name": "AGX_SUITE",
        "kind": "file",
        "default": "evals/suite.yaml",
        "must_exist": True,
        "help": "The eval suite: cases, golden files (relative to this file) and gates.",
    },
    {
        "name": "AGX_CONFIGS_DIR",
        "kind": "dir",
        "default": "configs",
        "must_exist": True,
        "help": "Config profiles offered as pipelines.",
    },
    {
        "name": "AGX_REPORTS_DIR",
        "kind": "dir",
        "default": "evals/reports",
        "must_exist": False,
        "help": "Where eval runs are saved and listed from (created when needed).",
    },
    # Then the run's own folders the page offers: each folder setting that says so on its field
    # (config.folder_settings), created when needed.
    *(
        {
            "name": f.variable,
            "kind": "dir",
            "default": f.default,
            "must_exist": False,
            "help": f.settings_page,
        }
        for f in sorted(folder_settings(), key=lambda f: f.page_order)
        if f.settings_page
    ),
]
# Shown but never written through the API: the API token guards the API itself.
READ_ONLY = frozenset({"AGX_API_TOKEN"})


def env_vars() -> list[dict[str, Any]]:
    """Every variable the Settings page lists: the registered providers' keys, then the
    others, then the folders."""
    keys = [
        {"name": name, "group": "Model providers", "secret": True, "help": help_text}
        for name, help_text in provider_key_vars()
    ]
    paths = [{**v, "group": "Paths", "secret": False} for v in PATH_VARS]
    return [*keys, *OTHER_VARS, *paths]


def allowed() -> set[str]:
    """The variables the Settings page may change."""
    return {v["name"] for v in env_vars()} - READ_ONLY


_DOTENV_LOCK = threading.Lock()
PATH_DEFAULTS: dict[str, str] = {v["name"]: v["default"] for v in PATH_VARS}
# Set where the server starts (never from the app): lets Settings point a folder outside the
# project, which otherwise it may not (an editable Settings page would reach any folder).
EXTERNAL_PATHS_VAR = "AGX_ALLOW_EXTERNAL_PATHS"


# One lock for every change to the process environment the server makes (each store has its own
# for its values, but os.environ is shared by every app in the process).
_ENVIRON = threading.Lock()


class EnvStore:
    """The server's own variables: a snapshot of the environment when the app started, and the
    changes the Settings page made since. Provider and tracing keys (any name not starting
    ``AGX``) are also set in ``os.environ`` when changed here: the model SDKs read them there."""

    def __init__(self, values: dict[str, str]) -> None:
        self._values = dict(values)
        self._lock = threading.Lock()

    def get(self, name: str, default: str | None = None) -> str | None:
        with self._lock:
            return self._values.get(name, default)

    def set(self, name: str, value: str | None) -> None:
        """Set ``name`` (``None`` unsets it)."""
        with self._lock, _ENVIRON:  # os.environ too: two requests may set keys at once
            if value is None:
                self._values.pop(name, None)
            else:
                self._values[name] = value
            if not name.startswith("AGX"):
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value

    def snapshot(self) -> dict[str, str]:
        """Every variable, as the settings loader reads them (``AGX__`` overrides included)."""
        with self._lock:
            return dict(self._values)


def mask(value: str) -> str:
    """A secret's preview: its last four characters, enough to tell two keys apart."""
    return f"...{value[-4:]}" if len(value) > 12 else "set"


def resolve(root: Path, raw: str) -> Path:
    """A path as the app uses it: relative ones are relative to the project root."""
    path = Path(raw).expanduser()
    return (path if path.is_absolute() else root / path).resolve()


def path_from_env(root: Path, name: str, env: EnvStore) -> Path:
    """Where path variable ``name`` points now: its value, else its default in PATH_VARS."""
    return resolve(root, env.get(name) or PATH_DEFAULTS[name])


def check_path(root: Path, name: str, value: str, env: EnvStore) -> str | None:
    """Why ``value`` is not usable for path variable ``name``, or None when it is.

    ``AGX_CONFIG`` must name a profile in the configs folder: a path anywhere else would let
    the Settings page point the server at any YAML file on the machine.
    """
    if name == "AGX_CONFIG":
        configs = path_from_env(root, "AGX_CONFIGS_DIR", env)
        path = resolve(root, value)
        if path.parent != configs or path.suffix not in {".yaml", ".yml"} or not path.is_file():
            return f"AGX_CONFIG must name a .yaml profile in {configs.name}/"
        return None
    spec = next((v for v in PATH_VARS if v["name"] == name), None)
    if spec is None:
        return None
    path = resolve(root, value)
    if env.get(EXTERNAL_PATHS_VAR) != "1" and not path.is_relative_to(root.resolve()):
        return (
            f"{name} must be inside the project folder ({root.name}); set "
            f"{EXTERNAL_PATHS_VAR}=1 where the server starts to allow folders elsewhere"
        )
    if spec["must_exist"] and not path.exists():
        return f"{shown_path(path, root)} does not exist"
    if path.exists() and (path.is_dir() != (spec["kind"] == "dir")):
        return f"{shown_path(path, root)} is not a {'folder' if spec['kind'] == 'dir' else 'file'}"
    if name == "AGX_SUITE" and not _loads_as_suite(path):
        # Any YAML file in the project would otherwise do (a profile, the compose file), and
        # every dataset page would then fail.
        return f"{shown_path(path, root)} is not an eval suite (a name and its cases)"
    return None


def _loads_as_suite(path: Path) -> bool:
    from agentic_extractor.evaluation import Suite

    try:
        Suite.load(path)
    except (OSError, ValueError, TypeError):  # ConfigError is a ValueError
        return False
    return True


def describe(
    dotenv: Path, env: EnvStore, root: Path | None = None, *, editable: bool = True
) -> list[dict[str, Any]]:
    """Every variable :func:`env_vars` lists, masked; ``editable`` says whether this request may
    change it (never a :data:`READ_ONLY` one; none when the request may not edit at all)."""
    saved = read_dotenv(dotenv)
    out = []
    for var in env_vars():
        value = env.get(var["name"])
        source = None
        if value is not None:
            source = ".env" if saved.get(var["name"]) == value else "environment"
        item = {
            **var,
            "set": value is not None and value != "",
            "preview": _preview(var, value),
            "source": source,
            "editable": editable and var["name"] not in READ_ONLY,
        }
        if "kind" in var and root is not None:
            effective = resolve(root, value or var["default"])
            item["effective"] = shown_path(effective, root)  # no server folder names
            if value:  # nor in the value as set (an absolute path from the environment)
                item["preview"] = shown_path(resolve(root, value), root)
            item["exists"] = effective.exists()
        out.append(item)
    return out


def _preview(var: dict[str, Any], value: str | None) -> str | None:
    if not value:
        return None
    if var["name"] in READ_ONLY:
        return "set"  # none of the token, ever: it opens the whole API
    return mask(value) if var["secret"] else value


def write(env: EnvStore, dotenv: Path, name: str, value: str | None, *, persist: bool) -> None:
    """Set (or with ``None`` unset) a variable for this server and optionally in ``.env``."""
    if name not in allowed():
        raise KeyError(name)
    env.set(name, value)
    if not persist:
        return
    with _DOTENV_LOCK:  # two requests saving at once: neither loses the other's line
        lines = dotenv.read_text(encoding="utf-8").splitlines() if dotenv.exists() else []
        kept = [ln for ln in lines if not ((m := DOTENV_LINE.match(ln)) and m.group(1) == name)]
        if value is not None:
            kept.append(f"{name}={value}")
        write_text_atomic(dotenv, "\n".join(kept) + "\n")


__all__ = ["EnvStore", "allowed", "describe", "env_vars", "write"]
