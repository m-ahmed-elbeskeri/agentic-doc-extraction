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
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from agentic_extractor.files import write_bytes_atomic

PRUNE_EVERY_S = 3600.0
STAGED_SUFFIX = ".part"  # a staged upload's file: not a PDF to pruning or to the data folder
_SAFE_STEM = re.compile(r"[^\w.\-]+")


@dataclass(frozen=True)
class Staged:
    """An upload written to disk, waiting for its job (see :meth:`UploadStore.stage`)."""

    part: Path  # where it is now
    final: Path  # the upload it becomes

    def keep(self) -> Path:
        """It becomes the upload (the same file uploaded before: that one, its age refreshed);
        the upload's path."""
        try:
            if self.final.exists():
                os.utime(self.final)
                self.part.unlink(missing_ok=True)
            else:
                self.part.replace(self.final)
        except PermissionError:
            # Another job with the same file made it a moment ago and has it open (Windows
            # refuses to replace or touch an open file): it is the same bytes, so use it.
            if not self.final.exists():
                raise
            self.part.unlink(missing_ok=True)
        return self.final

    def discard(self) -> None:
        """Delete it: its job was refused, cancelled or failed before it ran."""
        self.part.unlink(missing_ok=True)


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
        staged = self.stage(data, filename)
        return staged.keep()

    def stage(self, data: bytes, filename: str) -> Staged:
        """Write ``data`` to a file of its own, not yet an upload: a request's PDF waiting for
        its job, so the queue holds a path, not the bytes. :meth:`Staged.keep` makes it the
        upload when the job runs; :meth:`Staged.discard` deletes it if the job never does."""
        self.folder.mkdir(parents=True, exist_ok=True)
        self.prune_if_due()
        # Always ``.pdf``: pruning finds it, and a case saved from it is served as a PDF. A ':'
        # or '?' in the client's name is not a file name on Windows.
        stem = _SAFE_STEM.sub("_", Path(Path(filename).name).stem)[:80] or "upload"
        final = self.folder / f"{hashlib.sha256(data).hexdigest()[:12]}-{stem}.pdf"
        part = self.folder / f".{uuid.uuid4().hex}{STAGED_SUFFIX}"
        write_bytes_atomic(part, data)
        return Staged(part, final)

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
        """Delete the uploads older than ``keep_days`` (and staged files left that old by a
        server that stopped before their job ran)."""
        cutoff = (self._clock() if now is None else now) - self.keep_days * 86400
        for old in [*self.folder.glob("*.pdf"), *self.folder.glob(f".*{STAGED_SUFFIX}")]:
            try:
                if old.stat().st_mtime < cutoff:
                    old.unlink()
            except OSError:  # in use or already gone: try again next time
                continue
