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
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import TracebackType
from typing import Any

import numpy as np
import pymupdf

from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import BBox, RGBImage, TextLine, TextSource
from agentic_extractor.errors import UnreadablePdf

# What PyMuPDF raises for a file it cannot read: not a PDF after all, damaged, or encrypted
# (ValueError: "document closed or encrypted" once a page is asked for).
PDF_READ_ERRORS: tuple[type[Exception], ...] = (
    pymupdf.FileDataError,
    pymupdf.EmptyFileError,
    pymupdf.mupdf.FzErrorBase,
    ValueError,
)


def looks_like_pdf(head: bytes) -> bool:
    """Whether a file's first bytes are a PDF's: ``%PDF-`` within the first 1 KB (where the
    format allows the header to sit, after a few bytes of anything)."""
    return b"%PDF-" in head[:1024]


# Re-entrant, so a helper may call another while holding it.
_LOCK = threading.RLock()
UNREADABLE = "it is damaged, encrypted or not a PDF"


@contextmanager
def _readable(name: str) -> Iterator[None]:
    """PyMuPDF's errors about the file as :class:`UnreadablePdf`, a user's mistake (the CLI
    exits 2, the API answers 400), with the library's own words in the cause only."""
    try:
        yield
    except UnreadablePdf:
        raise
    except PDF_READ_ERRORS as exc:
        raise UnreadablePdf(f"{name} cannot be read: {UNREADABLE}") from exc


class PdfDocument:
    """An open PDF (from a path or from its bytes). Use as a context manager, or :meth:`close`."""

    def __init__(self, source: Path | str | bytes, name: str | None = None) -> None:
        # How an error names it: the file's name (a PDF read from bytes may give its own).
        self.name = name or ("the PDF" if isinstance(source, bytes) else Path(source).name)
        with _LOCK, _readable(self.name):
            if isinstance(source, bytes):
                self._doc: Any = pymupdf.open(stream=source, filetype="pdf")
            else:
                self._doc = pymupdf.open(str(source))
            if self._doc.needs_pass:  # it opens, but no page can be read
                self._doc.close()
                raise UnreadablePdf(f"{self.name} cannot be read: it is encrypted")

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
        with _LOCK, _readable(self.name):
            page = self._doc[number - 1]
            size = (float(page.rect.width), float(page.rect.height))
            del page  # freed under the lock too
        return size

    def render(self, number: int, dpi: int) -> RGBImage:
        """Page ``number`` as an RGB image at ``dpi``."""
        with _LOCK, _readable(self.name):
            page = self._doc[number - 1]
            pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB, alpha=False)
            shape = (pix.height, pix.width, 3)
            # Own the memory: the pixmap's buffer is freed with ``pix``.
            image: RGBImage = np.frombuffer(pix.samples, dtype=np.uint8).reshape(shape).copy()
            del pix, page
        return image

    def render_png(self, number: int, dpi: int) -> bytes:
        """Page ``number`` as PNG bytes at ``dpi``."""
        with _LOCK, _readable(self.name):
            page = self._doc[number - 1]
            pix = page.get_pixmap(dpi=dpi)
            png = bytes(pix.tobytes("png"))
            del pix, page
        return png

    def text(self, number: int) -> str:
        """The plain text of page ``number``'s text layer ("" for a scan)."""
        with _LOCK, _readable(self.name):
            page = self._doc[number - 1]
            text = str(page.get_text())
            del page
        return text

    def text_dict(self, number: int) -> dict[str, Any]:
        """Page ``number``'s text layer as PyMuPDF's ``get_text("dict")``: blocks, lines, spans."""
        with _LOCK, _readable(self.name):
            page = self._doc[number - 1]
            found: dict[str, Any] = page.get_text("dict")
            del page
        return found


def page_count(source: Path | str | bytes) -> int:
    """How many pages the PDF at ``source`` has."""
    with PdfDocument(source) as doc:
        return doc.page_count


def text_layer_lines(doc: PdfDocument, number: int) -> list[TextLine]:
    width, height = doc.page_size(number)
    lines: list[TextLine] = []
    for block in doc.text_dict(number)["blocks"]:
        for line in block.get("lines", []):
            text = "".join(span["text"] for span in line["spans"]).strip()
            if not text:
                continue
            x0, y0, x1, y1 = line["bbox"]
            bbox = BBox(x0 / width, y0 / height, x1 / width, y1 / height)
            lines.append(TextLine(text, bbox, 1.0, number, TextSource.TEXT_LAYER))
    return lines


def usable_text_layer(doc: PdfDocument, number: int, config: OcrConfig) -> list[TextLine]:
    """Page ``number``'s text-layer lines when the page counts as digital (at least
    ``ocr.min_text_layer_chars`` of text, and ``ocr.use_text_layer`` on); else none, and the
    page is OCR'd. The one rule for "has a text layer", wherever it is asked."""
    if not config.use_text_layer:
        return []
    lines = text_layer_lines(doc, number)
    return lines if sum(len(ln.text) for ln in lines) >= config.min_text_layer_chars else []
