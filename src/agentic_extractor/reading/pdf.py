"""Every PyMuPDF call in the project, behind one process-wide lock.

PyMuPDF documents no support for multithreading, and the project calls it from job workers
(the OCR agent), request threads (page images, page counts and sizes) and the cross-check's
readers at once. So nothing else imports ``pymupdf``: it is opened, read and rendered only
through :class:`PdfDocument`, whose every call holds :data:`_LOCK`. Rendering is under 1% of
a run's time (OCR is the rest), so serialising it costs nothing measurable.

Pages are numbered from 1, as everywhere else in the project.
"""

from __future__ import annotations

import threading
from pathlib import Path
from types import TracebackType
from typing import Any

import numpy as np
import pymupdf

from agentic_extractor.core.records import RGBImage

# Re-entrant, so a helper may call another while holding it.
_LOCK = threading.RLock()


class PdfDocument:
    """An open PDF (from a path or from its bytes). Use as a context manager, or :meth:`close`."""

    def __init__(self, source: Path | str | bytes) -> None:
        with _LOCK:
            if isinstance(source, bytes):
                self._doc: Any = pymupdf.open(stream=source, filetype="pdf")
            else:
                self._doc = pymupdf.open(str(source))

    def __enter__(self) -> PdfDocument:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()

    def close(self) -> None:
        with _LOCK:
            self._doc.close()

    @property
    def page_count(self) -> int:
        with _LOCK:
            return int(self._doc.page_count)

    def page_size(self, number: int) -> tuple[float, float]:
        """(width, height) of page ``number``, in points."""
        with _LOCK:
            page = self._doc[number - 1]
            size = (float(page.rect.width), float(page.rect.height))
            del page  # freed under the lock too
        return size

    def render(self, number: int, dpi: int) -> RGBImage:
        """Page ``number`` as an RGB image at ``dpi``."""
        with _LOCK:
            page = self._doc[number - 1]
            pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB, alpha=False)
            shape = (pix.height, pix.width, 3)
            # Own the memory: the pixmap's buffer is freed with ``pix``.
            image: RGBImage = np.frombuffer(pix.samples, dtype=np.uint8).reshape(shape).copy()
            del pix, page
        return image

    def render_png(self, number: int, dpi: int) -> bytes:
        """Page ``number`` as PNG bytes at ``dpi``."""
        with _LOCK:
            page = self._doc[number - 1]
            pix = page.get_pixmap(dpi=dpi)
            png = bytes(pix.tobytes("png"))
            del pix, page
        return png

    def text(self, number: int) -> str:
        """The plain text of page ``number``'s text layer ("" for a scan)."""
        with _LOCK:
            page = self._doc[number - 1]
            text = str(page.get_text())
            del page
        return text

    def text_dict(self, number: int) -> dict[str, Any]:
        """Page ``number``'s text layer as PyMuPDF's ``get_text("dict")``: blocks, lines, spans."""
        with _LOCK:
            page = self._doc[number - 1]
            found: dict[str, Any] = page.get_text("dict")
            del page
        return found


def page_count(source: Path | str | bytes) -> int:
    """How many pages the PDF at ``source`` has."""
    with PdfDocument(source) as doc:
        return doc.page_count
