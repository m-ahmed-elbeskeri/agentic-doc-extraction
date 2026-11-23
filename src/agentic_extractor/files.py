"""Atomic file writes for the on-disk caches.

The web app runs extractions on several worker threads, and two of them can fill the same cache
entry at once. Writing in place would let a reader see a half-written file; writing to a
temporary file in the same folder and renaming it over the target never does.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)
_REPLACE_ATTEMPTS = 5  # Windows refuses a rename while another thread has the target open


FileVersion = tuple[str, int, int]


def file_version(path: Path) -> FileVersion:
    """A file as a cache key: its resolved path, modification time (ns) and size, so a cache
    keyed on it reads the file again whenever it changes. ``OSError`` if it is not there."""
    stat = path.stat()
    return str(path.resolve()), stat.st_mtime_ns, stat.st_size


def write_text_atomic(path: Path, text: str) -> None:
    """Write ``text`` to ``path`` (UTF-8, LF on every OS, as in the repository) so that readers
    see the old file or the new one."""
    write_bytes_atomic(path, text.encode("utf-8"))


def write_bytes_atomic(path: Path, data: bytes) -> None:
    """Write ``data`` to ``path`` so that readers see the old file or the new one.

    A target that exists and is not a regular file (``/dev/null``, Windows' ``nul``, a pipe)
    cannot be replaced by a rename, and has no readers to protect: it is written directly.
    """
    if path.exists() and not path.is_file() and not path.is_dir():
        with path.open("wb") as out:
            out.write(data)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    tmp.write_bytes(data)
    try:
        for attempt in range(_REPLACE_ATTEMPTS):
            try:
                tmp.replace(path)
                return
            except PermissionError:
                if attempt == _REPLACE_ATTEMPTS - 1:
                    raise
                time.sleep(0.05 * (attempt + 1))
    finally:
        tmp.unlink(missing_ok=True)


def write_json_atomic(path: Path, data: Any, **dumps: Any) -> None:
    """:func:`write_text_atomic` of ``json.dumps(data, **dumps)``."""
    write_text_atomic(path, json.dumps(data, **dumps))


def read_kept_or_cached(
    kept: list[str], cache_dir: str | None, name: str
) -> tuple[Any | None, Path | None]:
    """A result by its cache ``name`` (``<digest>.json``, ``regions/<digest>.json``): from the
    first kept folder that has it, else the cache; and where to cache a new one (None without a
    cache). Kept results come first, so they are what every machine reads."""
    for folder in kept:
        if (found := read_json_cache(Path(folder) / name)) is not None:
            return found, None
    cache = Path(cache_dir) / name if cache_dir else None
    return read_json_cache(cache), cache


def read_json_cache(path: Path | None) -> Any | None:
    """A cache entry, or None if there is none or it cannot be read. A damaged entry (cut off
    by a crash, edited by hand) is a miss, so the work is done again and the entry rewritten,
    instead of failing the run."""
    if path is None or not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        log.warning("ignoring unreadable cache entry %s: %s", path, exc)
        return None
