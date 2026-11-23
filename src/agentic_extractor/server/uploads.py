"""The uploaded PDFs: named, written and pruned in one place.

An upload is kept as ``<hash>-<name>.pdf`` (the first 12 hex digits of its sha256, then the
client's file name reduced to letters, digits, ``-``, ``_`` and ``.``), so the same file
uploaded twice is one file, and a case saved from it gets its own name back. Uploads older than
``AGX_UPLOAD_KEEP_DAYS`` are deleted; a run whose upload is gone can no longer show its pages
(410). Pruning walks the folder, so it runs at most once every :data:`PRUNE_EVERY_S` seconds,
not on every upload.
"""

from __future__ import annotations

import hashlib
import os
import re
import threading
import time
from collections.abc import Callable
from pathlib import Path

from agentic_extractor.files import write_bytes_atomic

PRUNE_EVERY_S = 3600.0
_SAFE_STEM = re.compile(r"[^\w.\-]+")


class UploadStore:
    def __init__(
        self, folder: Path, keep_days: float, clock: Callable[[], float] = time.time
    ) -> None:
        self.folder = folder
        self.keep_days = keep_days
        self._clock = clock
        self._pruned_at: float | None = None  # never yet: the first upload prunes
        self._lock = threading.Lock()

    def save(self, data: bytes, filename: str) -> Path:
        """Keep ``data`` (a PDF's bytes) as an upload; its path. The same file again is not
        rewritten (a job may be reading it): only its age is refreshed."""
        self.folder.mkdir(parents=True, exist_ok=True)
        self.prune_if_due()
        # Always ``.pdf``: pruning finds it, and a case saved from it is served as a PDF. A ':'
        # or '?' in the client's name is not a file name on Windows.
        stem = _SAFE_STEM.sub("_", Path(Path(filename).name).stem)[:80] or "upload"
        pdf = self.folder / f"{hashlib.sha256(data).hexdigest()[:12]}-{stem}.pdf"
        if pdf.exists():
            os.utime(pdf)
        else:
            write_bytes_atomic(pdf, data)
        return pdf

    def holds(self, pdf: Path) -> bool:
        """Whether ``pdf`` is one of the uploads (not a PDF of the data folder)."""
        return pdf.resolve().is_relative_to(self.folder.resolve())

    @staticmethod
    def own_name(pdf: Path) -> str:
        """An upload's file name without its hash prefix (``mine.pdf``)."""
        return pdf.name.split("-", 1)[-1]

    def prune_if_due(self) -> None:
        """:meth:`prune`, unless it ran less than :data:`PRUNE_EVERY_S` seconds ago."""
        now = self._clock()
        with self._lock:
            if self._pruned_at is not None and now - self._pruned_at < PRUNE_EVERY_S:
                return
            self._pruned_at = now
        self.prune(now)

    def prune(self, now: float | None = None) -> None:
        """Delete the uploads older than ``keep_days``."""
        cutoff = (self._clock() if now is None else now) - self.keep_days * 86400
        for old in self.folder.glob("*.pdf"):
            try:
                if old.stat().st_mtime < cutoff:
                    old.unlink()
            except OSError:  # in use or already gone: try again next time
                continue
