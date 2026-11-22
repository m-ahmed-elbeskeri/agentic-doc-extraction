"""A run's folders (caches, hand-off folders): made absolute under the project root for a
run, and shown relative to it again in a report."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from agentic_extractor.config import Settings


def resolve_paths(given: Settings, root: Path) -> Settings:
    """A copy of ``given`` with its relative paths (the OCR and response caches, the hand-off
    folders, a template given as a YAML file) made absolute under the project ``root``: they
    belong to the project, whatever folder the CLI or the server was started from. Used by
    both."""
    settings = given.model_copy(deep=True)

    def under_root(value: str) -> str:
        path = Path(value).expanduser()
        return str(path if path.is_absolute() else root / path)

    for section in (settings.ocr, settings.vlm):
        if section.cache_dir:
            section.cache_dir = under_root(section.cache_dir)
    settings.ocr.kept_results = [under_root(p) for p in settings.ocr.kept_results]
    settings.vlm.handoff_dir = under_root(settings.vlm.handoff_dir)
    settings.vlm.handoff_answers = [under_root(p) for p in settings.vlm.handoff_answers]
    if is_template_file(settings.pipeline.template):  # a form id is left as it is
        settings.pipeline.template = under_root(settings.pipeline.template)
    return settings


def is_template_file(template: str) -> bool:
    """Whether ``pipeline.template`` names a YAML file rather than a registered form's id."""
    return Path(template).suffix in {".yaml", ".yml"}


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
    for section, key in (
        ("ocr", "cache_dir"),
        ("vlm", "cache_dir"),
        ("vlm", "handoff_dir"),
        ("pipeline", "template"),
    ):
        if isinstance(out.get(section), dict) and key in out[section]:
            out[section][key] = shown(out[section][key])
    for section, key in (("vlm", "handoff_answers"), ("ocr", "kept_results")):
        if isinstance(out.get(section), dict) and isinstance(out[section].get(key), list):
            out[section][key] = [shown(p) for p in out[section][key]]
    return out
