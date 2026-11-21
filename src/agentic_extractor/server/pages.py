"""Page images for the web app, rendered from the PDF on request and cached."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import Response

from agentic_extractor.reading.pdf import PdfDocument

VIEWER_DPI = 140  # the Playground viewer: about 1,600 px on the long side
DATASET_DPI = 110  # the Dataset pages' thumbnails and viewer


@lru_cache(maxsize=96)
def _render(path: str, mtime: float, number: int, dpi: int) -> bytes:
    """``mtime`` is part of the cache key, so a replaced file is rendered again."""
    with PdfDocument(path) as doc:
        if not 1 <= number <= doc.page_count:
            raise HTTPException(404, "no such page")
        return doc.render_png(number, dpi)


def page_response(pdf: Path, number: int, dpi: int) -> Response:
    """One page of ``pdf`` as a PNG response: 404 for a page it does not have, 410 once the
    file is gone (an upload older than ``AGX_UPLOAD_KEEP_DAYS`` is deleted)."""
    try:
        mtime = pdf.stat().st_mtime
    except FileNotFoundError as exc:
        raise HTTPException(410, f"{pdf.name} is no longer kept on the server") from exc
    png = _render(str(pdf), mtime, number, dpi)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})
