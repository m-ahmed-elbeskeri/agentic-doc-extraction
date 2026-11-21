"""Environment variables the web app can show and set: provider keys, tracing secrets, folders.

Only names on :data:`ENV_VARS` can be read or written through the API, values are never sent
back (only a masked preview), and writes are accepted from the local machine only unless
``AGX_ENV_EDIT=1``. A value can be kept for this server process or saved to the project's
``.env`` (git-ignored), which the server loads at start-up.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

ENV_VARS: list[dict[str, Any]] = [
    {
        "name": "ANTHROPIC_API_KEY",
        "group": "Model providers",
        "secret": True,
        "help": "Claude: the default vision model (provider anthropic, or BAML with anthropic).",
    },
    {
        "name": "OPENAI_API_KEY",
        "group": "Model providers",
        "secret": True,
        "help": "OpenAI models through LiteLLM or BAML.",
    },
    {
        "name": "GEMINI_API_KEY",
        "group": "Model providers",
        "secret": True,
        "help": "Gemini models through LiteLLM.",
    },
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
    {
        "name": "AGX__VLM__CACHE_DIR",
        "kind": "dir",
        "default": ".cache/vlm",
        "must_exist": False,
        "help": "Model response cache: identical requests are never sent twice.",
    },
    {
        "name": "AGX__OCR__CACHE_DIR",
        "kind": "dir",
        "default": ".cache/ocr",
        "must_exist": False,
        "help": "OCR result cache.",
    },
    {
        "name": "AGX__VLM__HANDOFF_DIR",
        "kind": "dir",
        "default": ".agx_handoff",
        "must_exist": False,
        "help": "Hand-off profiles: model requests are written here and answers read back.",
    },
]
ENV_VARS += [{**v, "group": "Paths", "secret": False} for v in PATH_VARS]
ALLOWED = {v["name"] for v in ENV_VARS}
_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$")


def _parse(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("#"):
            continue
        if m := _LINE.match(line):
            raw = m.group(2)
            if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "'\"":
                raw = raw[1:-1]
            values[m.group(1)] = raw
    return values


def load_dotenv(path: Path) -> list[str]:
    """Load ``KEY=value`` lines into ``os.environ`` without overriding what is already set."""
    loaded = []
    for name, value in _parse(path).items():
        if name not in os.environ:
            os.environ[name] = value
            loaded.append(name)
    return loaded


def mask(value: str) -> str:
    return f"{value[:4]}...{value[-2:]}" if len(value) > 12 else "set"


def resolve(root: Path, raw: str) -> Path:
    """A path as the app uses it: relative ones are relative to the project root."""
    path = Path(raw).expanduser()
    return (path if path.is_absolute() else root / path).resolve()


def check_path(root: Path, name: str, value: str) -> str | None:
    """Why ``value`` is not usable for path variable ``name``, or None when it is."""
    spec = next((v for v in PATH_VARS if v["name"] == name), None)
    if spec is None:
        return None
    path = resolve(root, value)
    if spec["must_exist"] and not path.exists():
        return f"{path} does not exist"
    if path.exists() and (path.is_dir() != (spec["kind"] == "dir")):
        return f"{path} is not a {'folder' if spec['kind'] == 'dir' else 'file'}"
    return None


def describe(dotenv: Path, root: Path | None = None) -> list[dict[str, Any]]:
    saved = _parse(dotenv)
    out = []
    for var in ENV_VARS:
        value = os.environ.get(var["name"])
        source = None
        if value is not None:
            source = ".env" if saved.get(var["name"]) == value else "environment"
        item = {
            **var,
            "set": value is not None and value != "",
            "preview": (mask(value) if var["secret"] else value) if value else None,
            "source": source,
        }
        if "kind" in var and root is not None:
            effective = resolve(root, value or var["default"])
            item["effective"] = str(effective)
            item["exists"] = effective.exists()
        out.append(item)
    return out


def write(dotenv: Path, name: str, value: str | None, *, persist: bool) -> None:
    """Set (or with ``None`` unset) a variable for this process and optionally in ``.env``."""
    if name not in ALLOWED:
        raise KeyError(name)
    if value is None:
        os.environ.pop(name, None)
    else:
        os.environ[name] = value
    if not persist:
        return
    lines = dotenv.read_text(encoding="utf-8").splitlines() if dotenv.exists() else []
    kept = [ln for ln in lines if not ((m := _LINE.match(ln)) and m.group(1) == name)]
    if value is not None:
        kept.append(f"{name}={value}")
    dotenv.write_text("\n".join(kept) + "\n", encoding="utf-8")
