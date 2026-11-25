"""The VLM extraction agent.

:class:`VlmExtractionAgent` makes one specialised request per output section (fan-out in
parallel), each seeing only that section's pages plus the OCR text as a hint.

The review agents are in :mod:`agentic_extractor.agents.review`; what every model agent shares
is in :mod:`agentic_extractor.vlm.model_io`.
"""

from __future__ import annotations

import math
import threading
from concurrent.futures import ThreadPoolExecutor
from string import Template

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.confidence import MAX_REVIEW_CONFIDENCE, VLM_DEFAULT_CONFIDENCE
from agentic_extractor.core.field_paths import flatten
from agentic_extractor.core.records import FieldCandidate, IssueCode, Severity
from agentic_extractor.core.schema import blank_to_none, section_schema, to_llm_schema
from agentic_extractor.core.state import DocumentState
from agentic_extractor.core.template import FormTemplate, VlmGroup
from agentic_extractor.errors import VlmConfigError
from agentic_extractor.reading import marks
from agentic_extractor.tracing import in_current_context
from agentic_extractor.vlm import VlmClient, VlmError, VlmImage, VlmRequest, VlmResponse
from agentic_extractor.vlm.base import prompt_hash
from agentic_extractor.vlm.model_io import Prices, kind_for, prompt, record_usage


class VlmExtractionAgent(Agent):
    name = "vlm_extractor"
    role = "A vision model reads each section from its page images"

    def __init__(self, client: VlmClient, prices: Prices | None = None) -> None:
        super().__init__()
        self.client = client
        self.prices = prices or Prices()

    def run(self, state: DocumentState) -> None:
        groups = [
            g for g in state.template.vlm_groups if any(state.has_section(s) for s in g.sections)
        ]
        workers = min(state.settings.vlm.max_concurrency, max(1, len(groups)))
        # A setup mistake (a refused key, no access to the model) fails every request alike:
        # after the first, the sections not yet sent are not sent (each would be billed).
        refused = threading.Event()

        def extract(group: VlmGroup) -> VlmResponse | VlmError | None:
            if refused.is_set():
                return None
            try:
                return self._extract(group, state)
            except VlmConfigError:
                refused.set()
                raise

        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="vlm") as pool:
            # Workers only call the model; everything that writes to the state happens here, on
            # the agent's own thread, in a fixed order.
            futures = [pool.submit(in_current_context(extract), g) for g in groups]
            try:
                answers = [f.result() for f in futures]
            except VlmConfigError:
                for future in futures:
                    future.cancel()
                raise
        results = [a for a in answers if a is not None]
        produced = 0
        read_from: dict[str, list[int]] = {}
        for group, response in zip(groups, results, strict=True):
            if isinstance(response, VlmError):
                self.issue(
                    state,
                    Severity.ERROR,
                    IssueCode.VLM_FAILED,
                    f"{group.key}: {response}",
                    group.key,
                )
                continue
            record_usage(state, self.name, response, self.prices)
            pages = read_from[group.key] = _group_pages(group, state)
            # Provenance: which model read the value, from which pages (no box: a model reads
            # the whole page images, so there is no one place on a page to point at).
            note = f"read by {response.model} from {_pages_text(pages)}"
            confidence = section_confidence(response.data)
            unsure = not gave_confidence(response.data)
            payload = blank_to_none(response.data.get(group.key))
            for path, value in flatten({group.key: payload}):
                if value is None or path == group.key:
                    continue
                if unsure:
                    # The default confidence is the review threshold itself, so nothing else
                    # flags these: a person checks each (not a model, as a repair is not).
                    self.issue(
                        state,
                        Severity.WARNING,
                        IssueCode.CONFIDENCE_MISSING,
                        f"{group.key}: the model gave no confidence for this section; check the "
                        "value against the page",
                        path,
                    )
                state.propose(
                    FieldCandidate(
                        path=path,
                        value=value,
                        confidence=confidence,
                        source=f"{self.name}:{response.model}",
                        raw=str(value),
                        notes=[note],
                        kind=kind_for(path, state),
                    ),
                    replace=True,
                )
                produced += 1
            # Nullable leaves that the model saw as blank (e.g. a child's NI number).
            for path, value in flatten({group.key: payload}):
                if value is None and self._nullable_in_template(path, state.template):
                    state.propose(
                        FieldCandidate(
                            path,
                            None,
                            confidence,
                            self.name,
                            kind=kind_for(path, state),
                        )
                    )
        self.tell(
            state,
            "candidates_proposed",
            f"{produced} candidates from {len(groups)} parallel section requests "
            f"({self.client.provider}:{self.client.model})",
            {"groups": [g.key for g in groups], "pages": read_from},
        )

    @staticmethod
    def _nullable_in_template(path: str, template: FormTemplate) -> bool:
        return any(path in spec.path and spec.null_if_blank for spec in template.fields)

    def _extract(self, group: VlmGroup, state: DocumentState) -> VlmResponse | VlmError:
        """One section group's request (run on a worker thread; it only reads the state)."""
        state.check_stop()  # a cancelled run sends no section it has not sent yet
        try:
            return self.client.complete_json(self.build_request(group, state))
        except VlmError as exc:
            return exc

    def build_request(self, group: VlmGroup, state: DocumentState) -> VlmRequest:
        sections = [s for s in group.sections if state.has_section(s)]
        pages = _group_pages(group, state)
        max_side = state.settings.vlm.image_max_side
        images = tuple(
            VlmImage(marks.to_png(state.page(p).image, max_side), f"Page {p}:") for p in pages
        )
        ocr_lines = "\n".join(
            f"[{ln.page}] ({ln.bbox.x0:.2f}, {ln.bbox.y0:.2f}) {ln.text}"
            for s in sections
            for ln in state.section_lines(s)
        )
        template = prompt("extract_group")
        text = Template(template).substitute(
            form_name=state.template.name,
            key=group.key,
            pages=", ".join(f"page {p}" for p in pages),
            sections=", ".join(state.template.section(s).title or s for s in sections),
            hints=f"Notes: {group.hints.strip()}" if group.hints else "",
            ocr_lines=ocr_lines or "(none)",
        )
        schema = {
            "type": "object",
            "properties": {
                group.key: to_llm_schema(section_schema(group.key, state.form.schema)),
                CONFIDENCE_KEY: CONFIDENCE_SCHEMA,
            },
            "required": [group.key, CONFIDENCE_KEY],
            "additionalProperties": False,
        }
        # Replayed by the section and its pages, not by the OCR hints' exact text or the schema.
        replay = (
            "extract",
            prompt_hash(template),
            group.key,
            tuple(pages),
            ("document", state.document_id),  # last: an answer is about one document
        )
        return VlmRequest(
            prompt("system"),
            text,
            images,
            schema,
            f"extract_{group.key}",
            replay,
            template_id=state.template.id,
        )


# One confidence per section request, not per field: a field each would double the schema.
CONFIDENCE_KEY = "confidence"
CONFIDENCE_SCHEMA = {
    "type": "number",
    "description": "How sure you are, from 0 to 1, that every value in this section is "
    "exactly what is written on the page (lower it for any value that was hard to read).",
}


def gave_confidence(data: dict[str, object]) -> bool:
    """Whether a section request's answer says how sure it is (a number; NaN and infinity are
    numbers too, and :func:`section_confidence` reads them as 0)."""
    given = data.get(CONFIDENCE_KEY)
    return isinstance(given, int | float) and not isinstance(given, bool)


def section_confidence(data: dict[str, object]) -> float:
    """The confidence a section request's answer gives its values: the model's own, at most
    ``MAX_REVIEW_CONFIDENCE`` (a model's reading never counts as certain); the fixed
    ``VLM_DEFAULT_CONFIDENCE`` where it gave none (an answer without the key, or a provider
    that does not return it); 0 for one that is not a number at all (NaN,
    infinity), which no comparison with a threshold would otherwise flag."""
    given = data.get(CONFIDENCE_KEY)
    if not gave_confidence(data) or not isinstance(given, int | float):
        return VLM_DEFAULT_CONFIDENCE
    if not math.isfinite(given):
        return 0.0
    return min(max(float(given), 0.0), MAX_REVIEW_CONFIDENCE)


def _group_pages(group: VlmGroup, state: DocumentState) -> list[int]:
    """The pages a section group's request shows the model: those of its sections found."""
    sections = [s for s in group.sections if state.has_section(s)]
    return sorted({p for s in sections for p in state.section_pages(s)})


def _pages_text(pages: list[int]) -> str:
    if not pages:
        return "no page"
    return f"page {pages[0]}" if len(pages) == 1 else f"pages {', '.join(map(str, pages))}"
