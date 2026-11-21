"""pdf.py: every PyMuPDF call behind one process-wide lock."""

from __future__ import annotations

import re
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf
import pytest

from agentic_extractor.reading.pdf import PdfDocument, page_count

ROOT = Path(__file__).resolve().parents[2]


def _everything(source: Path | bytes) -> tuple[Any, ...]:
    """What each helper gives for page 1 of ``source``, opened and closed again."""
    with PdfDocument(source) as doc:
        return (
            doc.page_count,
            doc.page_size(1),
            doc.render(1, 40).tobytes(),
            doc.render_png(1, 30),
            doc.text(1),
            len(doc.text_dict(1)["blocks"]),
        )


def test_the_helpers_read_a_pdf_from_a_path_or_its_bytes(small_pdf: Path) -> None:
    assert _everything(small_pdf) == _everything(small_pdf.read_bytes())
    assert page_count(small_pdf) == 1
    with PdfDocument(small_pdf) as doc:
        image = doc.render(1, 40)
        width, height = doc.page_size(1)
    assert image.dtype == np.uint8 and image.shape[2] == 3
    assert (
        abs(image.shape[1] - width * 40 / 72) <= 1 and abs(image.shape[0] - height * 40 / 72) <= 1
    )


def test_many_threads_at_once_get_the_same_answers_and_never_overlap_in_pymupdf(
    small_pdf: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    expected = _everything(small_pdf)
    inside = 0
    most = 0
    count_lock = threading.Lock()

    def tracked(call: Callable[..., Any]) -> Callable[..., Any]:
        def run(*args: Any, **kwargs: Any) -> Any:
            nonlocal inside, most
            with count_lock:
                inside += 1
                most = max(most, inside)
            try:
                time.sleep(0.001)  # widen the window an unlocked caller would overlap in
                return call(*args, **kwargs)
            finally:
                with count_lock:
                    inside -= 1

        return run

    monkeypatch.setattr(pymupdf, "open", tracked(pymupdf.open))
    for name in ("get_pixmap", "get_text"):
        monkeypatch.setattr(pymupdf.Page, name, tracked(getattr(pymupdf.Page, name)))

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: _everything(small_pdf), range(48)))
    assert all(r == expected for r in results)
    assert most == 1  # no two threads were ever inside PyMuPDF together


def test_nothing_else_imports_pymupdf() -> None:
    """PyMuPDF is reached through pdf.py only, so its lock covers every call. The one
    exception writes PDFs, once, on one thread: the held-out generator."""
    importer = re.compile(r"^\s*(import|from)\s+(pymupdf|fitz)\b", re.MULTILINE)
    offenders = [
        str(path.relative_to(ROOT))
        for folder in ("src", "scripts")
        for path in (ROOT / folder).rglob("*.py")
        if path.name not in {"pdf.py", "make_heldout.py"}
        and importer.search(path.read_text(encoding="utf-8"))
    ]
    assert offenders == []
