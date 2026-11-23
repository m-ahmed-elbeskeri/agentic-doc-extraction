"""Page images for the web app, rendered from the PDF on request and kept, within a memory
budget (``AGX_PAGE_CACHE_MB``), to be shown again."""

from __future__ import annotations

import threading
from collections import OrderedDict
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import Response

from agentic_extractor.reading.pdf import PdfDocument

VIEWER_DPI = 140  # the Playground viewer: about 1,600 px on the long side
DATASET_DPI = 110  # the Dataset pages' thumbnails and viewer

_Key = tuple[str, float, int, int]  # path, mtime (a replaced file is rendered again), page, dpi


class PageCache:
    """Rendered PNGs, least recently shown dropped first once they hold more than
    ``max_bytes``; a page bigger than the whole budget is rendered and not kept.

    At most ``renders`` pages are rendered at once (``AGX_PAGE_RENDERS``): rendering runs on the
    request threads, not the job queue, and holds a full page image while it does. A request
    that cannot start one within ``wait_s`` gets 503 and a Retry-After, as a full queue does."""

    def __init__(self, max_bytes: int, renders: int = 4, wait_s: float = 30.0) -> None:
        self.max_bytes = max_bytes
        self.wait_s = wait_s
        self._renders = threading.BoundedSemaphore(renders)
        self._pngs: OrderedDict[_Key, bytes] = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()

    @property
    def size(self) -> int:
        """The bytes the cache holds now."""
        return self._bytes

    def page(self, path: Path, mtime: float, number: int, dpi: int) -> bytes:
        key = (str(path), mtime, number, dpi)
        with self._lock:
            if (png := self._pngs.get(key)) is not None:
                self._pngs.move_to_end(key)
                return png
        if not self._renders.acquire(timeout=self.wait_s):
            raise HTTPException(
                503, "busy rendering pages: retry shortly", headers={"Retry-After": "5"}
            )
        try:
            png = _render(path, number, dpi)  # outside the lock: other pages need not wait
        finally:
            self._renders.release()
        with self._lock:
            if key not in self._pngs and len(png) <= self.max_bytes:
                self._pngs[key] = png
                self._bytes += len(png)
                while self._bytes > self.max_bytes:
                    _, dropped = self._pngs.popitem(last=False)
                    self._bytes -= len(dropped)
        return png


def _render(path: Path, number: int, dpi: int) -> bytes:
    with PdfDocument(path) as doc:
        if not 1 <= number <= doc.page_count:
            raise HTTPException(404, "no such page")
        return doc.render_png(number, dpi)


def page_response(cache: PageCache, pdf: Path, number: int, dpi: int) -> Response:
    """One page of ``pdf`` as a PNG response: 404 for a page it does not have, 410 once the
    file is gone (an upload older than ``AGX_UPLOAD_KEEP_DAYS`` is deleted)."""
    try:
        mtime = pdf.stat().st_mtime
    except FileNotFoundError as exc:
        raise HTTPException(410, f"{pdf.name} is no longer kept on the server") from exc
    png = cache.page(pdf, mtime, number, dpi)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})
