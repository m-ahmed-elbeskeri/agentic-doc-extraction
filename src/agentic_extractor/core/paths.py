"""Tiny dotted-path helpers: ``trustee_details[0].surname`` <-> nested dict/list."""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from typing import Any

_TOKEN = re.compile(r"([^.\[\]]+)|\[(\d+)\]")

PathPart = str | int


def parse_path(path: str) -> list[PathPart]:
    parts: list[PathPart] = []
    for name, index in _TOKEN.findall(path):
        parts.append(int(index) if index else name)
    if not parts:
        raise ValueError(f"empty path: {path!r}")
    return parts


def format_path(parts: list[PathPart]) -> str:
    out = ""
    for part in parts:
        if isinstance(part, int):
            out += f"[{part}]"
        else:
            out += f".{part}" if out else part
    return out


def set_path(doc: dict[str, Any], path: str, value: Any) -> None:
    """Set ``value`` at ``path``, creating intermediate dicts/lists as needed."""
    parts = parse_path(path)
    node: Any = doc
    for i, part in enumerate(parts[:-1]):
        nxt = parts[i + 1]
        container: Any = [] if isinstance(nxt, int) else {}
        if isinstance(part, int):
            while len(node) <= part:
                node.append(None)
            if node[part] is None:
                node[part] = container
            node = node[part]
        else:
            node = node.setdefault(part, container)
    last = parts[-1]
    if isinstance(last, int):
        while len(node) <= last:
            node.append(None)
        node[last] = value
    else:
        node[last] = value


def get_path(doc: Any, path: str, default: Any = None) -> Any:
    node = doc
    for part in parse_path(path):
        try:
            node = node[part]
        except (KeyError, IndexError, TypeError):
            return default
    return node


def flatten(doc: Any, prefix: str = "") -> Iterator[tuple[str, Any]]:
    """Yield ``(path, leaf_value)`` for every scalar leaf (None included)."""
    if isinstance(doc, dict):
        for key, value in doc.items():
            yield from flatten(value, f"{prefix}.{key}" if prefix else str(key))
    elif isinstance(doc, list):
        for i, value in enumerate(doc):
            yield from flatten(value, f"{prefix}[{i}]")
    else:
        yield prefix, doc


def glob_to_regex(pattern: str) -> re.Pattern[str]:
    """A path glob as a regex: ``*`` matches within one path segment, ``[*]`` any list index."""
    rx = re.escape(pattern).replace(r"\[\*\]", r"\[\d+\]").replace(r"\*", r"[^.\[\]]*")
    return re.compile(rf"^{rx}$")


def matches_any(path: str, patterns: Iterable[str]) -> bool:
    """Whether ``path`` matches one of the path globs ``patterns``."""
    return any(glob_to_regex(p).match(path) for p in patterns)
