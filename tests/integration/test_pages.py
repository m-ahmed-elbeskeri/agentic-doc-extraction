"""The page-image cache: bounded by bytes, not by count."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import threading
from pathlib import Path

from agentic_extractor.server.pages import PageCache


def test_the_page_cache_keeps_to_its_memory_budget(small_pdf: Path) -> None:
    mtime = small_pdf.stat().st_mtime
    one = len(PageCache(2**30).page(small_pdf, mtime, 1, 50))
    cache = PageCache(int(one * 2.5))  # room for two renders of this size
    for dpi in (50, 50, 51, 52, 53):
        cache.page(small_pdf, mtime, 1, dpi)
    assert cache.size <= cache.max_bytes and len(cache._pngs) == 2
    # The least recently shown go first; the latest stay.
    assert [key[3] for key in cache._pngs] == [52, 53]
    tiny = PageCache(10)  # smaller than any page: rendered, never kept
    assert tiny.page(small_pdf, mtime, 1, 50).startswith(b"\x89PNG") and tiny.size == 0


def test_renders_past_the_limit_wait_then_get_a_503(
    small_pdf: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Rendering is bounded (AGX_PAGE_RENDERS): a request that cannot start one in time is
    told to retry, and the cache serves pages it holds without waiting."""
    from agentic_extractor.errors import Busy, http_status
    from agentic_extractor.server import pages

    mtime = small_pdf.stat().st_mtime
    cache = PageCache(2**30, renders=1, wait_s=0.2)
    cache.page(small_pdf, mtime, 1, 50)  # kept: shown again without a render
    gate, started = threading.Event(), threading.Event()
    real = pages._render

    def slow(path: Path, number: int, dpi: int) -> bytes:
        started.set()
        gate.wait(5)
        return real(path, number, dpi)

    monkeypatch.setattr(pages, "_render", slow)
    busy = threading.Thread(target=cache.page, args=(small_pdf, mtime, 1, 60))
    busy.start()
    assert started.wait(5)
    with pytest.raises(Busy) as refused:
        cache.page(small_pdf, mtime, 1, 70)  # the one render slot is taken
    assert http_status(refused.value) == 503 and refused.value.retry_after_s == 5
    assert cache.page(small_pdf, mtime, 1, 50).startswith(b"\x89PNG")  # from the cache
    gate.set()
    busy.join()
