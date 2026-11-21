"""The page-image cache: bounded by bytes, not by count."""

from __future__ import annotations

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
