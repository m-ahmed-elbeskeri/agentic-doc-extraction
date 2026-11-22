"""OCR cross-check agent: a second reader that never changes a value, only doubts it."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

from agentic_extractor.agents.base import Agent
from agentic_extractor.agents.regions import AnswerRegionReader, RegionLine, scanned_text_answers
from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import BBox, IssueCode, Severity, squash
from agentic_extractor.core.state import DocumentState
from agentic_extractor.ocr_engines import LazyOcrEngine, OcrEngine
from agentic_extractor.reading.normalize import normalize
from agentic_extractor.tracing import in_current_context


@dataclass(frozen=True, slots=True)
class _Answer:
    path: str
    kind: str  # normaliser kind
    value: Any
    page: int
    box: BBox


class OcrCrossCheckAgent(Agent):
    """Each handwritten answer is cropped and recognised again, at a different resolution from
    the page-level pass, then normalised the same way. Where the two readings disagree the field
    is queued for review (``OCR_DISAGREES``). Two independent misreads rarely agree, so on the
    golden set this flags every wrong field, including ones the first read was confident about
    (a username read as ``Janedoetrusfee`` at 0.96); it also flags some right ones, which the
    reviewer then confirms.
    """

    name = "ocr_cross_check"
    role = "A second, independent OCR read; a disagreement flags the field"

    def __init__(self, config: OcrConfig, engine: OcrEngine | None = None) -> None:
        super().__init__()
        self.config = config
        self.engine = engine or LazyOcrEngine(config)

    def run(self, state: DocumentState) -> None:
        answers = [
            _Answer(cand.path, spec.normalize, cand.value, cand.page or 1, cand.bbox)
            for spec, cand in scanned_text_answers(state)
            if cand.value is not None
            and cand.bbox is not None
            and not state.review.answered(cand.path)
        ]
        readings = self._second_reads(state, answers) if answers else []
        cfg = state.settings.normalization
        disagree = 0
        for answer, lines in zip(answers, readings, strict=True):
            second = " ".join(ln["text"] for ln in lines)
            again = normalize(answer.kind, second, cfg, today=state.today)
            canon = again.value if again.ok and again.value is not None else second
            if squash(str(canon)) == squash(str(answer.value)):
                continue
            disagree += 1
            self.issue(
                state,
                Severity.WARNING,
                IssueCode.OCR_DISAGREES,
                f"a second read of the answer gives {second!r}",
                answer.path,
                reviewable=True,
            )
        self.tell(
            state,
            "cross_checked",
            f"re-read {len(answers)} handwritten answer(s); "
            f"{disagree} disagree with the first read",
            {"checked": len(answers), "disagree": disagree},
        )

    def _second_reads(self, state: DocumentState, answers: list[_Answer]) -> list[list[RegionLine]]:
        """The crops are read in parallel, within the process-wide OCR budget."""
        labels = state.template.label_vocabulary()
        with (
            AnswerRegionReader(
                self.config, self.engine, state.source, labels, state.template.defaults
            ) as reader,
            ThreadPoolExecutor(max_workers=max(1, self.config.workers)) as pool,
        ):
            # In the run's trace context, as every worker thread is (see tracing).
            read = in_current_context(lambda a: reader.read_answer(a.page, a.box))
            return list(pool.map(read, answers))
