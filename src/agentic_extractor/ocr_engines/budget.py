"""The process-wide OCR budget: how many images are being recognised at once, in total.

Every OCR call in the process (page-level OCR and the re-reads of single answers, for every
document in flight) takes a slot from the one :data:`OCR_BUDGET`, so concurrent requests queue
for the CPU instead of oversubscribing it. A caller passes its own limit (``ocr.workers``): it
waits until fewer than that many recognitions are running anywhere in the process. Callers
with different limits therefore share one count rather than getting a budget each.
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager


class OcrBudget:
    def __init__(self) -> None:
        self._busy = 0
        self._changed = threading.Condition()

    @property
    def busy(self) -> int:
        """Recognitions running now."""
        with self._changed:
            return self._busy

    @contextmanager
    def slot(self, limit: int) -> Iterator[None]:
        """Hold one slot while fewer than ``limit`` (at least 1) are in use process-wide."""
        limit = max(1, limit)
        with self._changed:
            self._changed.wait_for(lambda: self._busy < limit)
            self._busy += 1
        try:
            yield
        finally:
            with self._changed:
                self._busy -= 1
                self._changed.notify_all()


OCR_BUDGET = OcrBudget()
