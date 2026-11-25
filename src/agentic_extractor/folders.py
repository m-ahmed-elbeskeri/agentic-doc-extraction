"""A run's folders (caches, hand-off folders): made absolute under the project root for a
run, and shown relative to it again in a report."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from agentic_extractor.config import Settings, folder_settings


def resolve_paths(given: Settings, root: Path) -> Settings:
    """A copy of ``given`` with its relative paths (the OCR and response caches, the hand-off
    folders, a template given as a YAML file) made absolute under the project ``root``: they
    belong to the project, whatever folder the CLI or the server was started from. Used by
    both."""
    settings = given.model_copy(deep=True)

    def under_root(value: str) -> str:
        path = Path(value).expanduser()
        return str(path if path.is_absolute() else root / path)

    for folder in folder_settings():
        section = getattr(settings, folder.section)
        value = getattr(section, folder.key)
        if folder.kind == "dirs":
            setattr(section, folder.key, [under_root(p) for p in value])
        elif value and (folder.kind == "dir" or is_template_file(value)):  # a form id: as it is
            setattr(section, folder.key, under_root(value))
    return settings


def is_template_file(template: str) -> bool:
    """Whether ``pipeline.template`` names a YAML file rather than a registered form's id."""
    return Path(template).suffix in {".yaml", ".yml"}


def without_root(text: str, root: Path) -> str:
    """``text`` (a message that may name files) with the project folder's own path taken out
    of the paths in it: ``<root>/data/x.pdf`` reads ``data/x.pdf``. For what an API client is
    told, which names no folder of the server's machine."""
    named = {str(root), str(root.resolve())}
    spellings = {form for path in named for form in (path, path.replace("\\", "/"))}
    for base in sorted(spellings, key=len, reverse=True):  # the longest first
        for sep in ("\\", "/"):
            text = text.replace(base + sep, "")
        text = text.replace(base, root.name)
    return text


def shown_path(path: Path, root: Path) -> str:
    """``path`` relative to the project root when inside it (as the app writes it back); one
    outside it, which someone set, as it is."""
    path, root = path.resolve(), root.resolve()
    return path.relative_to(root).as_posix() if path.is_relative_to(root) else str(path)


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
    for folder in folder_settings():
        section = out.get(folder.section)
        if not isinstance(section, dict) or folder.key not in section:
            continue
        value = section[folder.key]
        section[folder.key] = [shown(p) for p in value] if isinstance(value, list) else shown(value)
    return out
