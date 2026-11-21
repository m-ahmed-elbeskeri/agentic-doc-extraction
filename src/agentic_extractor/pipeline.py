"""Orchestrator: wires the agents into a strategy-specific workflow.

rules   OCR -> Layout -> RulesExtraction -> OcrRefinement -> Normalize -> Reconcile
        -> Validate -> Synthesize
vlm     OCR -> Layout -> VlmExtraction (parallel per section) -> Normalize -> Validate -> Synthesize
hybrid  rules ... -> Validate --(flagged fields)--> VlmReview -> Normalize -> Reconcile
                   -> Validate   (repeat up to pipeline.max_review_rounds) -> Synthesize
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from agentic_extractor.agents import (
    Agent,
    LayoutAgent,
    NormalizationAgent,
    OcrAgent,
    OcrCrossCheckAgent,
    OcrRefinementAgent,
    ReconciliationAgent,
    RulesExtractionAgent,
    SynthesisAgent,
    ValidationAgent,
    VlmEscalationAgent,
    VlmExtractionAgent,
    VlmReviewAgent,
)
from agentic_extractor.config import Settings
from agentic_extractor.metrics import run_metrics
from agentic_extractor.ocr_engines import OcrEngine
from agentic_extractor.state import DocumentState
from agentic_extractor.template import load_template
from agentic_extractor.tracing import configure_tracing, flush, span, trace_id_of, trace_url
from agentic_extractor.types import Severity
from agentic_extractor.vlm import VlmClient, create_vlm_client, credentials_available
from agentic_extractor.vlm.traced import TracedVlm

log = logging.getLogger(__name__)


@dataclass(slots=True)
class ExtractionResult:
    document: dict[str, Any]
    state: DocumentState
    elapsed_s: float

    @property
    def issues(self) -> list[dict[str, Any]]:
        return [i.to_dict() for i in self.state.issues]

    def report(self) -> dict[str, Any]:
        state = self.state
        sev = {s.value: sum(1 for i in state.issues if i.severity == s) for s in Severity}
        return {
            "source": state.source.name,
            "template": state.template.id,
            "strategy": state.strategy,
            "summary": {
                "fields_extracted": sum(
                    1 for c in state.candidates.values() if c.value is not None
                ),
                "issues": sev,
                "needs_human_review": sev["error"] > 0 or sev["warning"] > 0,
                "elapsed_s": round(self.elapsed_s, 2),
            },
            "issues": self.issues,
            "fields": [
                c.to_dict() for _, c in sorted(state.candidates.items()) if c.value is not None
            ],
            # Answer areas the template located but where no value was read: shown to reviewers
            # so a missing value is as visible as a wrong one.
            "unread": [
                {"path": path, "page": page, "bbox": bbox.as_list()}
                for path, (page, bbox) in sorted(state.regions.items())
                if state.candidates.get(path) is None or state.candidates[path].value is None
            ],
            "agent_trace": [m.to_dict() for m in state.messages],
            "timings_s": {k: round(v, 3) for k, v in state.timings.items()},
            "vlm_usage": state.usage,
            "metrics": run_metrics(state, self.elapsed_s),
            "trace": {
                "id": state.trace_id,
                "url": trace_url(state.settings.tracing, state.trace_id),
            },
            "config": state.settings.model_dump(mode="json"),
        }


class ExtractionPipeline:
    def __init__(
        self,
        settings: Settings | None = None,
        *,
        vlm_client: VlmClient | None = None,
        escalation_client: VlmClient | None = None,  # the cascade's stronger model (tests)
        ocr_engine: OcrEngine | None = None,
        today: date | None = None,
    ) -> None:
        self.settings = settings or Settings()
        self._vlm_client = vlm_client
        self._escalation_client = escalation_client
        self._ocr_engine = ocr_engine
        self._today = today

    # ------------------------------------------------------------------ strategy
    def resolve_strategy(self) -> str:
        strategy = self.settings.pipeline.strategy
        if strategy != "auto":
            return strategy
        if self._vlm_client is not None or credentials_available(self.settings.vlm):
            return "hybrid"
        log.info("no VLM credentials found - running the offline `rules` strategy")
        return "rules"

    def _vlm(self) -> VlmClient:
        if self._vlm_client is None:
            self._vlm_client = create_vlm_client(
                self.settings.vlm, capture_content=self.settings.tracing.capture_content
            )
        elif not isinstance(self._vlm_client, TracedVlm):  # an injected client
            self._vlm_client = TracedVlm(
                self._vlm_client, capture_content=self.settings.tracing.capture_content
            )
        return self._vlm_client

    def _escalation(self) -> VlmClient | None:
        """The stronger model low-confidence review answers go to (vlm.escalate_model)."""
        model = self.settings.vlm.escalate_model
        if not model:
            return None
        if self._escalation_client is None:
            config = self.settings.vlm.model_copy(update={"model": model})
            self._escalation_client = create_vlm_client(
                config, capture_content=self.settings.tracing.capture_content
            )
        return self._escalation_client

    # ------------------------------------------------------------------ run
    def run(self, pdf_path: str | Path) -> ExtractionResult:
        source = Path(pdf_path)
        if not source.is_file():
            raise FileNotFoundError(source)
        strategy = self.resolve_strategy()
        state = DocumentState(
            source=source,
            settings=self.settings,
            template=load_template(self.settings.pipeline.template),
            strategy=strategy,
        )
        configure_tracing(self.settings.tracing)
        start = time.perf_counter()
        with span(
            f"extract {source.name}",
            "CHAIN",
            **{
                "agx.file": source.name,
                "agx.strategy": strategy,
                "agx.template": state.template.id,
                "agx.vlm.model": self.settings.vlm.model if strategy != "rules" else None,
            },
        ) as current:
            state.trace_id = trace_id_of(current)
            self._run(state, strategy)
            result = ExtractionResult(state.output, state, time.perf_counter() - start)
            metrics = run_metrics(state, result.elapsed_s)
            for key, value in {
                "agx.pages": metrics["pages"]["total"],
                "agx.fields_extracted": metrics["review"]["fields_extracted"],
                "agx.fields_flagged": metrics["review"]["fields_flagged"],
                "agx.straight_through_rate": metrics["review"]["straight_through_rate"],
                "agx.cost_usd": metrics["cost"]["usd"],
                "gen_ai.usage.input_tokens": metrics["cost"]["input_tokens"],
                "gen_ai.usage.output_tokens": metrics["cost"]["output_tokens"],
            }.items():
                if value is not None:
                    current.set_attribute(key, value)
        flush()
        return result

    def _run(self, state: DocumentState, strategy: str) -> None:
        source = state.source
        state.send("orchestrator", "ocr", "start", f"strategy={strategy}, file={source.name}")

        ocr = OcrAgent(self.settings.ocr, self._ocr_engine)
        normalize, reconcile = NormalizationAgent(), ReconciliationAgent()
        validate, synthesize = ValidationAgent(self._today), SynthesisAgent()

        steps: list[Agent] = [ocr, LayoutAgent()]
        if strategy == "vlm":
            steps += [VlmExtractionAgent(self._vlm()), normalize, validate]
        else:
            steps.append(RulesExtractionAgent())
            if self.settings.ocr.reread_regions:
                steps.append(OcrRefinementAgent(self.settings.ocr, self._ocr_engine))
            steps += [normalize, reconcile]
            if self.settings.ocr.cross_check:
                steps.append(OcrCrossCheckAgent(self.settings.ocr, self._ocr_engine))
            steps.append(validate)
        for agent in steps:
            agent(state)

        if strategy == "hybrid":
            reviewer = VlmReviewAgent(self._vlm())
            stronger = self._escalation()
            # A cascade: answers the reviewer is unsure of go to the escalation agent.
            review_steps: list[Agent] = [reviewer]
            if stronger is not None:
                review_steps.append(VlmEscalationAgent(stronger))
            for round_no in range(1, self.settings.pipeline.max_review_rounds + 1):
                if not state.review_queue:
                    break
                state.send(
                    "orchestrator",
                    "vlm_reviewer",
                    "review_round",
                    f"round {round_no}: {len(state.review_queue)} field(s)",
                )
                for agent in (*review_steps, normalize, reconcile, validate):
                    agent(state)

        synthesize(state)
