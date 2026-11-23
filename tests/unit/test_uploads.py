"""The upload store: one file per content, the client's name kept safe, pruning throttled."""

from __future__ import annotations

import os
from pathlib import Path

from agentic_extractor.server.uploads import PRUNE_EVERY_S, UploadStore


def test_an_upload_is_kept_once_under_its_hash_and_a_safe_name(tmp_path: Path) -> None:
    store = UploadStore(tmp_path / "uploads", keep_days=7)
    first = store.save(b"%PDF one", "some/folder/my scan?.PDF")
    assert first.name.endswith("-my_scan_.pdf") and first.read_bytes() == b"%PDF one"
    assert store.save(b"%PDF one", "again.pdf").name.startswith(first.name[:12])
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
    store.save(b"%PDF a", "a.pdf")
    assert not old.exists()  # the first upload prunes
    stale()
    now[0] += 60
    store.save(b"%PDF b", "b.pdf")
    assert old.exists()  # a minute later: not walked again
    now[0] += PRUNE_EVERY_S
    store.save(b"%PDF c", "c.pdf")
    assert not old.exists()
