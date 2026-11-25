"""The upload store: one file per content, the client's name kept safe, pruning throttled."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import os
from pathlib import Path
from typing import Any

from agentic_extractor.server.uploads import PRUNE_EVERY_S, UploadStore


def test_an_upload_is_kept_once_under_its_hash_and_a_safe_name(tmp_path: Path) -> None:
    store = UploadStore(tmp_path / "uploads", keep_days=7)
    first = store.stage(b"%PDF one", "some/folder/my scan?.PDF").keep()
    assert first.name.endswith("-my_scan_.pdf") and first.read_bytes() == b"%PDF one"
    assert store.stage(b"%PDF one", "again.pdf").keep().name.startswith(first.name[:12])
    assert store.holds(first) and not store.holds(tmp_path / "elsewhere.pdf")
    assert UploadStore.own_name(first) == "my_scan_.pdf"


def test_pruning_runs_on_the_first_upload_then_at_most_once_an_interval(tmp_path: Path) -> None:
    now = [1_000_000.0]
    store = UploadStore(tmp_path, keep_days=1, clock=lambda: now[0])
    old = tmp_path / "old.pdf"

    def stale() -> None:
        old.write_bytes(b"%PDF")
        os.utime(old, (now[0] - 2 * 86400, now[0] - 2 * 86400))

    stale()
    store.stage(b"%PDF a", "a.pdf").keep()
    assert not old.exists()  # the first upload prunes
    stale()
    now[0] += 60
    store.stage(b"%PDF b", "b.pdf").keep()
    assert old.exists()  # a minute later: not walked again
    now[0] += PRUNE_EVERY_S
    store.stage(b"%PDF c", "c.pdf").keep()
    assert not old.exists()


def test_two_jobs_keeping_the_same_upload_at_once_both_get_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The second finds the first made the upload a moment ago and has it open (Windows refuses
    the rename): it uses that file, and its own staged copy goes."""
    store = UploadStore(tmp_path, keep_days=7)
    first, second = store.stage(b"%PDF same", "a.pdf"), store.stage(b"%PDF same", "a.pdf")
    real = Path.replace

    def racing(self: Path, target: Any) -> Path:
        if self == second.part:  # the first job wins the race just before this rename
            real(first.part, first.final)
            raise PermissionError("the file is open in another process")
        return real(self, target)

    monkeypatch.setattr(Path, "replace", racing)
    assert second.keep() == first.final and first.final.read_bytes() == b"%PDF same"
    assert not list(tmp_path.glob(".*.part"))
