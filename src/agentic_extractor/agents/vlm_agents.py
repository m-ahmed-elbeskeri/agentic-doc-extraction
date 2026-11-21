"""VLM-backed agents.

* :class:`VlmExtractionAgent` - one specialised request per output section (fan-out in
  parallel), each seeing only that section's pages plus the OCR text as a hint.
* :class:`VlmReviewAgent` - the critic loop: receives the fields the validation agent
  flagged, looks at tight image crops of just those fields and returns corrections.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from functools import cache
from importlib import resources
from string import Template
from typing import Any

from agentic_extractor import vision
from agentic_extractor.agents.base import Agent
from agentic_extractor.paths import flatten
from agentic_extractor.schema import section_schema, to_llm_schema
from agentic_extractor.state import DocumentState
from agentic_extractor.template import FormTemplate, VlmGroup
from agentic_extractor.tracing import in_current_context
from agentic_extractor.types import BBox, FieldCandidate, Severity
from agentic_extractor.vlm import VlmClient, VlmError, VlmImage, VlmRequest, VlmResponse

VLM_DEFAULT_CONFIDENCE = 0.9


@cache
def prompt(name: str) -> str:
    return (
        resources.files("agentic_extractor.resources.prompts")
        .joinpath(f"{name}.md")
        .read_text(encoding="utf-8")
    )


def kind_for(path: str, template: FormTemplate) -> str:
    for spec in template.fields:
        if path in spec.path:
            return spec.normalize
    leaf = path.rsplit(".", 1)[-1]
    if leaf.endswith(("_consent", "_attached")) or leaf in {"deceased", "born_in_uk"}:
        return "bool"
    return "text"


def _record_usage(state: DocumentState, agent: str, response: VlmResponse) -> None:
    usage = state.usage.setdefault(
        agent,
        {
            "requests": 0,
            "cached": 0,
            "input_tokens": 0,
            "output_tokens": 0,
            "billed_input_tokens": 0,
            "billed_output_tokens": 0,
            "model": response.model,
        },
    )
    tokens_in = response.usage.get("input_tokens", 0)
    tokens_out = response.usage.get("output_tokens", 0)
    usage["requests"] += 1
    usage["cached"] += int(response.cached)
    usage["input_tokens"] += tokens_in
    usage["output_tokens"] += tokens_out
    if not response.cached:  # a cache hit costs nothing
        usage["billed_input_tokens"] += tokens_in
        usage["billed_output_tokens"] += tokens_out
    if response.usage.get("estimated"):  # counted by the hand-off provider, not the API
        usage["estimated"] = 1


class VlmExtractionAgent(Agent):
    name = "vlm_extractor"

    def __init__(self, client: VlmClient) -> None:
        super().__init__()
        self.client = client

    def run(self, state: DocumentState) -> None:
        groups = [
            g for g in state.template.vlm_groups if any(state.has_section(s) for s in g.sections)
        ]
        workers = min(state.settings.vlm.max_concurrency, max(1, len(groups)))
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="vlm") as pool:
            results = list(
                pool.map(in_current_context(lambda g: self._safe_extract(g, state)), groups)
            )
        produced = 0
        for group, response in zip(groups, results, strict=True):
            if response is None:
                continue
            _record_usage(state, self.name, response)
            payload = response.data.get(group.key)
            for path, value in flatten({group.key: payload}):
                if value is None or path == group.key:
                    continue
                state.propose(
                    FieldCandidate(
                        path=path,
                        value=value,
                        confidence=VLM_DEFAULT_CONFIDENCE,
                        source=f"{self.name}:{response.model}",
                        raw=str(value),
                        kind=kind_for(path, state.template),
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
                            VLM_DEFAULT_CONFIDENCE,
                            self.name,
                            kind=kind_for(path, state.template),
                        )
                    )
        state.send(
            self.name,
            "normalizer",
            "candidates_proposed",
            f"{produced} candidates from {len(groups)} parallel section requests "
            f"({self.client.provider}:{self.client.model})",
            {"groups": [g.key for g in groups]},
        )

    @staticmethod
    def _nullable_in_template(path: str, template: FormTemplate) -> bool:
        return any(path in spec.path and spec.null_if_blank for spec in template.fields)

    def _safe_extract(self, group: VlmGroup, state: DocumentState) -> VlmResponse | None:
        try:
            return self.client.complete_json(self.build_request(group, state))
        except VlmError as exc:
            self.issue(state, Severity.ERROR, "VLM_FAILED", f"{group.key}: {exc}", group.key)
            return None

    def build_request(self, group: VlmGroup, state: DocumentState) -> VlmRequest:
        sections = [s for s in group.sections if state.has_section(s)]
        pages = sorted({p for s in sections for p in state.section_pages(s)})
        max_side = state.settings.vlm.image_max_side
        images = tuple(
            VlmImage(vision.to_png(state.page(p).image, max_side), f"Page {p}:") for p in pages
        )
        ocr_lines = "\n".join(
            f"[{ln.page}] ({ln.bbox.x0:.2f}, {ln.bbox.y0:.2f}) {ln.text}"
            for s in sections
            for ln in state.section_lines(s)
        )
        text = Template(prompt("extract_group")).substitute(
            form_name=state.template.name,
            key=group.key,
            pages=", ".join(f"page {p}" for p in pages),
            sections=", ".join(state.template.section(s).title or s for s in sections),
            hints=f"Notes: {group.hints.strip()}" if group.hints else "",
            ocr_lines=ocr_lines or "(none)",
        )
        schema = {
            "type": "object",
            "properties": {group.key: to_llm_schema(section_schema(group.key))},
            "required": [group.key],
            "additionalProperties": False,
        }
        return VlmRequest(prompt("system"), text, images, schema, f"extract_{group.key}")


class VlmReviewAgent(Agent):
    name = "vlm_reviewer"
    independent = False  # see VlmEscalationAgent
    MAX_FIELDS_PER_REQUEST = 20

    def __init__(self, client: VlmClient) -> None:
        super().__init__()
        self.client = client

    def run(self, state: DocumentState) -> None:
        queue = [p for p in state.review_queue if p not in state.reviewed]
        if not queue:
            return
        batch = queue[: self.MAX_FIELDS_PER_REQUEST]
        request, reviewable = self.build_request(batch, state)
        state.reviewed.update(batch)
        if not reviewable:
            return
        try:
            response = self.client.complete_json(request)
        except VlmError as exc:
            self.issue(state, Severity.WARNING, "VLM_REVIEW_FAILED", str(exc))
            return
        _record_usage(state, self.name, response)
        vlm = state.settings.vlm
        changed = 0
        doubtful: list[str] = []
        for item in response.data.get("reviews", []):
            if item.get("path") not in reviewable:
                continue
            changed += self.apply(state, item, response.model)
            # A cascade hands the answers this model is unsure of to the escalation agent.
            if vlm.escalate_model and float(item.get("confidence") or 0.0) < vlm.escalate_below:
                doubtful.append(str(item.get("path")))
        state.send(
            self.name,
            "normalizer",
            "fields_reviewed",
            f"reviewed {len(reviewable)} flagged field(s); {changed} corrected",
            {"reviewed": reviewable, "changed": changed},
        )
        if doubtful:
            state.escalation_queue.extend(doubtful)
            state.send(
                self.name,
                "vlm_escalation",
                "escalate",
                f"{len(doubtful)} answer(s) below {vlm.escalate_below:.2f} confidence",
                {"paths": doubtful},
            )

    def apply(self, state: DocumentState, item: dict[str, Any], model: str) -> int:
        """Apply one review answer; 1 if it changed the value."""
        path = item.get("path")
        value = item.get("value")
        confidence = float(item.get("confidence") or 0.0)
        reason = str(item.get("reason") or "")
        current = state.candidates.get(path)  # type: ignore[arg-type]
        old = current.value if current else None
        state.pre_review.setdefault(str(path), old)
        if value is None and current is None:
            return 0
        if current is not None and str(old) == str(value):
            current.confidence = max(current.confidence, min(confidence, 0.95))
            current.notes.append(f"confirmed by {self.name}: {reason}")
            return 0
        # A value that passed every check was sent only for low confidence. Replacing it
        # needs a confident reviewer: a weaker model misreading the crop would otherwise
        # turn a right answer into a wrong one that no check flags.
        override_at = state.settings.pipeline.review_override_confidence
        if current is not None and old is not None and confidence < override_at:
            problems = [i for i in state.issues if i.path == path and i.code != "LOW_CONFIDENCE"]
            if not problems:
                current.notes.append(
                    f"review read {value!r} at confidence {confidence:.2f}, below "
                    f"{override_at:.2f}: kept {old!r}"
                )
                self.issue(
                    state,
                    Severity.WARNING,
                    "REVIEW_DISAGREES",
                    f"The reviewer read {value!r} (confidence {confidence:.2f}); "
                    f"kept {old!r} for a person to check",
                    path,
                )
                return 0
        state.propose(
            FieldCandidate(
                path=str(path),
                value=value,
                confidence=min(confidence, 0.95),
                source=f"{self.name}:{model}",
                raw=None if old is None else str(old),
                page=current.page if current else None,
                bbox=current.bbox if current else None,
                notes=[f"review changed {old!r} -> {value!r}: {reason} ({self.name})"],
                kind=current.kind if current else kind_for(str(path), state.template),
            ),
            replace=True,
        )
        return 1

    def build_request(self, paths: list[str], state: DocumentState) -> tuple[VlmRequest, list[str]]:
        images: list[VlmImage] = []
        items: list[str] = []
        reviewable: list[str] = []
        for i, path in enumerate(paths, start=1):
            located = self._locate(path, state)
            if located is None:
                continue
            page_no, box = located
            image = state.page(page_no).image
            crop = vision.crop(
                image,
                BBox(
                    max(0.0, box.x0 - 0.02),
                    max(0.0, box.y0 - 0.035),
                    min(1.0, box.x1 + 0.02),
                    min(1.0, box.y1 + 0.015),
                ),
            )
            if crop.size == 0:
                continue
            images.append(VlmImage(vision.to_png(crop), f"Crop {i} - field `{path}`:"))
            cand = state.candidates.get(path)
            current = cand.value if cand else None
            # The escalation agent gives an independent second opinion: it is shown the value
            # the first reviewer was shown, not the first reviewer's answer.
            shown = state.pre_review.get(path, current) if self.independent else current
            reasons = "; ".join(
                f"{iss.code}: {iss.message}" for iss in state.issues if iss.path == path
            )
            items.append(
                f"{i}. `{path}` (format: {cand.kind if cand else kind_for(path, state.template)})"
                f" - current value: {shown!r} - flagged: {reasons or 'n/a'}"
            )
            reviewable.append(path)
        text = Template(prompt("review_fields")).substitute(
            form_name=state.template.name, items="\n".join(items)
        )
        schema = {
            "type": "object",
            "properties": {
                "reviews": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string", "enum": reviewable or [""]},
                            "value": {"type": ["string", "null"]},
                            "confidence": {"type": "number"},
                            "reason": {"type": "string"},
                        },
                        "required": ["path", "value", "confidence", "reason"],
                        "additionalProperties": False,
                    },
                }
            },
            "required": ["reviews"],
            "additionalProperties": False,
        }
        return VlmRequest(prompt("system"), text, tuple(images), schema, "review"), reviewable

    @staticmethod
    def _locate(path: str, state: DocumentState) -> tuple[int, BBox] | None:
        cand = state.candidates.get(path)
        if cand and cand.page and cand.bbox:
            return cand.page, cand.bbox
        return state.regions.get(path)


class VlmEscalationAgent(VlmReviewAgent):
    """The second opinion in a review cascade.

    The reviewer runs on a cheap model and passes on every answer it gave below
    `vlm.escalate_below` confidence. This agent re-reads only those crops with a stronger model
    (`vlm.escalate_model`) and its answers stand. If it cannot answer, the reviewer's do.
    """

    name = "vlm_escalation"
    independent = True

    def run(self, state: DocumentState) -> None:
        paths = list(dict.fromkeys(state.escalation_queue))[: self.MAX_FIELDS_PER_REQUEST]
        state.escalation_queue.clear()
        if not paths:
            return
        request, reviewable = self.build_request(paths, state)
        if not reviewable:
            return
        try:
            response = self.client.complete_json(request)
        except VlmError as exc:
            self.issue(state, Severity.WARNING, "VLM_ESCALATION_FAILED", str(exc))
            return
        _record_usage(state, self.name, response)
        changed = sum(
            self.apply(state, item, response.model)
            for item in response.data.get("reviews", [])
            if item.get("path") in reviewable
        )
        state.send(
            self.name,
            "normalizer",
            "fields_reviewed",
            f"re-read {len(reviewable)} doubtful answer(s) with {response.model}; "
            f"{changed} changed",
            {"reviewed": reviewable, "changed": changed},
        )
