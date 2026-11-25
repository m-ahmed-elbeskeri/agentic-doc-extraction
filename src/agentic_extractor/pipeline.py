"""Orchestrator: wires the agents into a strategy-specific workflow.

rules   OCR -> Layout -> RulesExtraction -> Normalize -> Reconcile [-> OcrCrossCheck]
        -> Validate -> Synthesize
vlm     OCR -> Layout -> VlmExtraction (parallel per section) -> Normalize -> Validate -> Synthesize
hybrid  rules ... -> Validate --(flagged fields)--> VlmReview [-> VlmEscalation]
                   -> Normalize -> Reconcile -> Validate
                   (repeat up to pipeline.max_review_rounds) -> Synthesize

``ocr.cross_check`` adds the cross-check agent. Every OCR step of a pipeline shares one
engine (:func:`~agentic_extractor.ocr_engines.shared_engine`).
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from datetime import date
from pathlib import Path
from typing import Any

from agentic_extractor.agents import (
    Agent,
    LayoutAgent,
    NormalizationAgent,
    OcrAgent,
    OcrCrossCheckAgent,
    ReconciliationAgent,
    RulesExtractionAgent,
    SynthesisAgent,
    ValidationAgent,
    VlmEscalationAgent,
    VlmExtractionAgent,
    VlmReviewAgent,
)
from agentic_extractor.agents.base import ReviewAgent
from agentic_extractor.config import RunStrategy, Settings, VlmConfig
from agentic_extractor.core.records import NEXT_AGENT, Issue, IssueCode, Severity
from agentic_extractor.core.shapes import RunMetrics, RunReport
from agentic_extractor.core.state import DocumentState
from agentic_extractor.errors import MissingFile, NotAPdf, VlmConfigError
from agentic_extractor.forms import form_contract, load_template
from agentic_extractor.metrics import run_metrics
from agentic_extractor.ocr_engines import OcrEngine, shared_engine
from agentic_extractor.reading.pdf import looks_like_pdf
from agentic_extractor.registries import check_settings
from agentic_extractor.run_report import run_report
from agentic_extractor.tracing import span, trace_id_of, tracing
from agentic_extractor.vlm import (
    LazyVlm,
    VlmClient,
    credentials_available,
    missing_credentials,
    shared_vlm_client,
)
from agentic_extractor.vlm.prices import Prices, prices_for
from agentic_extractor.vlm.traced import TracedVlm

log = logging.getLogger(__name__)


@dataclass(slots=True)
class ExtractionResult:
    document: dict[str, Any]
    state: DocumentState
    elapsed_s: float
    metrics: RunMetrics | None = None  # run_metrics(), filled by the pipeline

    @property
    def issues(self) -> list[dict[str, Any]]:
        return [i.to_dict() for i in self.state.issues]

    def report(self) -> RunReport:
        """The run report (:mod:`agentic_extractor.run_report`)."""
        return run_report(self.state, self.elapsed_s, self.metrics)


def require_credentials(settings: Settings) -> None:
    """:class:`VlmConfigError` if a model strategy of ``settings`` has no credentials for a
    model it calls. Asked before work is queued (the CLI, the server), without building a
    pipeline for it."""
    if settings.pipeline.strategy in ("rules", "auto"):
        return
    for config in settings.model_configs():
        if (why := missing_credentials(config)) is not None:
            raise VlmConfigError(why)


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
        self.settings = check_settings(settings or Settings())
        self._vlm_client = vlm_client
        self._escalation_client = escalation_client
        self._ocr_engine = ocr_engine
        self._today = today

    # ------------------------------------------------------------------ strategy
    def resolve_strategy(self) -> RunStrategy:
        strategy = self.settings.pipeline.strategy
        if strategy != "auto":
            return strategy
        # Hybrid only with every model it would call (the cascade's stronger one too): a key
        # missing for the escalation model would fail half-way through, after paying for some.
        if self._vlm_client is not None or all(
            map(credentials_available, self.settings.model_configs())
        ):
            vlm = self.settings.vlm
            log.warning(
                "strategy auto: credentials found, so crops of the flagged fields go to %s "
                "(%s) and are billed; use the rules strategy to keep the document offline",
                vlm.provider,
                vlm.model,
            )
            return "hybrid"
        log.info("no VLM credentials found - running the offline `rules` strategy")
        return "rules"

    def require_credentials(self) -> None:
        """:class:`VlmConfigError` now, not mid-run, if a model strategy has no credentials."""
        if self._vlm_client is None:  # a client given (a test's) needs none
            require_credentials(self.settings)

    # ------------------------------------------------------------------ shared clients
    def _ocr(self) -> OcrEngine:
        """One engine for every OCR step (and, through shared_engine, every pipeline)."""
        if self._ocr_engine is None:
            self._ocr_engine = shared_engine(self.settings.ocr)
        return self._ocr_engine

    def _vlm(self) -> VlmClient:
        if self._vlm_client is None:
            self._vlm_client = self._lazy(self.settings.vlm)
        self._vlm_client = self._traced(self._vlm_client)
        return self._vlm_client

    def _escalation(self) -> tuple[VlmClient, Prices] | None:
        """The stronger model low-confidence review answers go to (vlm.escalate_model), and
        its prices; None without one."""
        stronger = self.settings.vlm.escalation()
        if stronger is None:
            return None
        if self._escalation_client is None:
            self._escalation_client = self._lazy(stronger)
        self._escalation_client = self._traced(self._escalation_client)
        prices = prices_for(
            stronger.model, stronger.price_input_per_mtok, stronger.price_output_per_mtok
        )
        return self._escalation_client, prices

    def _prices(self) -> Prices:
        """The prices of the main model (vlm.model): the profile's, else the price table's."""
        vlm = self.settings.vlm
        return prices_for(vlm.model, vlm.price_input_per_mtok, vlm.price_output_per_mtok)

    def _lazy(self, config: VlmConfig) -> VlmClient:
        """A client built on its first request, so planning a run, or a run that makes no
        model call, needs no SDK client or credentials."""
        capture = self.settings.tracing.capture_content
        return LazyVlm(
            lambda: shared_vlm_client(config, capture_content=capture),
            config.provider,
            config.model,
        )

    def _traced(self, client: VlmClient) -> VlmClient:
        """Wrap ``client`` so each model call gets a trace span (injected clients included)."""
        if isinstance(client, TracedVlm | LazyVlm):  # a lazy client builds a traced one
            return client
        return TracedVlm(client, capture_content=self.settings.tracing.capture_content)

    # ------------------------------------------------------------------ run
    def run(self, pdf_path: str | Path, *, stop: threading.Event | None = None) -> ExtractionResult:
        """Run the strategy's agents on ``pdf_path``. Setting ``stop`` from another thread
        ends the run before the next agent with :class:`RunStopped`."""
        source = Path(pdf_path)
        if not source.is_file():
            raise MissingFile(f"file not found: {source}")
        with source.open("rb") as head:  # what the server checks of an upload, for every caller
            if not looks_like_pdf(head.read(1024)):
                raise NotAPdf(f"not a PDF: {source} (no %PDF- header in its first 1 KB)")
        self.require_credentials()
        strategy = self.resolve_strategy()
        template = load_template(self.settings.pipeline.template)
        state = DocumentState(
            source=source,
            settings=self.settings,
            template=template,
            form=form_contract(template.id),
            strategy=strategy,
            stop=stop,
            today=self._today or date.today(),
        )
        start = time.perf_counter()
        with (
            tracing(self.settings.tracing),
            span(
                f"extract {source.name}",
                "CHAIN",
                **{
                    "agx.file": source.name,
                    "agx.strategy": strategy,
                    "agx.template": state.template.id,
                    "agx.vlm.model": self.settings.vlm.model if strategy != "rules" else None,
                },
            ) as current,
        ):
            state.trace_id = trace_id_of(current)
            self._run(state, strategy)
            elapsed = time.perf_counter() - start
            metrics = run_metrics(state, elapsed)
            result = ExtractionResult(state.output, state, elapsed, metrics)
            for key, value in _span_attributes(metrics).items():
                if value is not None:
                    current.set_attribute(key, value)
        return result

    def plan(self, strategy: RunStrategy) -> Plan:
        """The agents ``strategy`` runs: the steps (once, in order), the review agents and the
        re-check agents (each review round). New agents are added here, behind a setting."""
        ocr = self.settings.ocr
        normalize, reconcile = NormalizationAgent(), ReconciliationAgent()
        validate = ValidationAgent()
        read: list[Agent] = [OcrAgent(ocr, self._ocr()), LayoutAgent()]
        if strategy == "vlm":
            if ocr.cross_check:
                log.warning("ocr.cross_check has no effect with the vlm strategy (no OCR reading)")
            extract = VlmExtractionAgent(self._vlm(), self._prices())
            return Plan(steps=[*read, extract, normalize, validate])
        steps = [*read, RulesExtractionAgent()]
        steps += [normalize, reconcile]
        if ocr.cross_check:
            steps.append(OcrCrossCheckAgent(ocr, self._ocr()))
        steps.append(validate)
        if strategy != "hybrid":
            return Plan(steps=steps)
        stronger = self._escalation()
        escalate_below = self.settings.vlm.escalate_below if stronger is not None else None
        review: list[ReviewAgent] = [
            VlmReviewAgent(self._vlm(), escalate_below=escalate_below, prices=self._prices())
        ]
        if stronger is not None:
            client, prices = stronger
            review.append(VlmEscalationAgent(client, prices=prices))
        return Plan(steps=steps, review=review, recheck=[normalize, reconcile, validate])

    def _run(self, state: DocumentState, strategy: RunStrategy) -> None:
        state.send("orchestrator", "ocr", "start", f"strategy={strategy}, file={state.source.name}")
        plan = self.plan(strategy)
        last = _run_in_order(state, plan.steps)
        _address(state, last, self._after_checks(state, plan, rounds_left=True))
        if plan.review:
            try:
                self._review_loop(state, plan)
            except VlmConfigError as exc:
                if not self._may_fall_back(state):
                    raise
                _fall_back_to_rules(state, exc)
        state.check_stop()
        SynthesisAgent()(state)

    def _may_fall_back(self, state: DocumentState) -> bool:
        """Fall back to rules on a refused key only under ``auto``, before any answer."""
        return self.settings.pipeline.strategy == "auto" and not state.review.has_answers()

    def _review_loop(self, state: DocumentState, plan: Plan) -> None:
        """Review the flagged fields and re-check them, until nothing is flagged or the rounds
        run out. Escalations happen within a round (see :mod:`.core.review_ledger`).
        """
        rounds = self.settings.pipeline.max_review_rounds
        for round_no in range(1, rounds + 1):
            if not _has_review_work(state, plan):
                break
            state.send(
                "orchestrator",
                _first_with_work(state, plan),
                "review_round",
                f"round {round_no}: {len(state.review.pending())} field(s)",
            )
            last = _run_in_order(state, plan.review)
            _address(state, last, plan.recheck[0].name if plan.recheck else SynthesisAgent.name)
            state.settle_reviewed()
            last = _run_in_order(state, plan.recheck)
            _address(state, last, self._after_checks(state, plan, rounds_left=round_no < rounds))
        # Even with no rounds, what was queued and never asked gets its NOT_REVIEWED.
        for agent in plan.review:
            agent.close(state)

    def _after_checks(self, state: DocumentState, plan: Plan, *, rounds_left: bool) -> str:
        """The recipient of the checks' messages: the first review agent with work if another
        round follows, else the synthesiser."""
        reviewing = rounds_left and self.settings.pipeline.max_review_rounds > 0
        if reviewing and plan.review and _has_review_work(state, plan):
            return _first_with_work(state, plan)
        return SynthesisAgent.name


@dataclass
class Plan:
    """A strategy's agents. ``steps`` run once, in order. With ``review`` agents (hybrid),
    review rounds follow: the review agents in order (the reviewer, then any escalation), then
    the ``recheck`` agents again."""

    steps: list[Agent]
    review: list[ReviewAgent] = field(default_factory=list)
    recheck: list[Agent] = field(default_factory=list)

    def describe(self) -> dict[str, list[dict[str, str]]]:
        """The plan as data for the web app's diagram: each part's agents in run order, with
        what each does (its ``role``). The synthesiser always ends the run."""

        def agents(group: Sequence[Agent]) -> list[dict[str, str]]:
            return [{"name": a.name, "role": a.role} for a in group]

        return {
            "steps": agents(self.steps),
            "review": agents(self.review),
            "recheck": agents(self.recheck),
            "final": agents([SynthesisAgent()]),
        }


def _fall_back_to_rules(state: DocumentState, exc: VlmConfigError) -> None:
    """End an ``auto`` run as a rules run after the provider refused it: the flags stay, and a
    ``VLM_REVIEW_FAILED`` warning says why nothing was reviewed."""
    vlm = state.settings.vlm
    message = (
        f"strategy auto: {vlm.provider} ({vlm.model}) refused the request ({exc}); the offline "
        "rules result stands and the flagged fields were not reviewed"
    )
    log.warning(message)
    state.strategy = "rules"
    state.issues.append(
        Issue(Severity.WARNING, IssueCode.VLM_REVIEW_FAILED, message, None, "orchestrator")
    )
    state.send("orchestrator", SynthesisAgent.name, "fallback", message)


def _first_with_work(state: DocumentState, plan: Plan) -> str:
    """The first review agent with work (the escalation agent when only escalations remain)."""
    return next((a.name for a in plan.review if a.has_work(state)), plan.review[0].name)


def _has_review_work(state: DocumentState, plan: Plan) -> bool:
    return any(agent.has_work(state) for agent in plan.review)


def _run_in_order(state: DocumentState, agents: Sequence[Agent]) -> int:
    """Run ``agents`` in order, addressing each one's messages to the agent that follows it.

    Who follows the last one depends on what it found (another review round, or the
    synthesiser), so its messages stay unaddressed: the returned index is where they start,
    for :func:`_address` once the orchestrator has decided.
    """
    last = len(state.messages)
    if not agents:  # nothing to run, and nobody's messages to address
        return last
    for agent, following in zip(agents, [*agents[1:], None], strict=True):
        state.check_stop()  # a cancelled run stops before its next agent
        last = len(state.messages)
        agent(state)
        if following is not None:
            _address(state, last, following.name)
    return last


def _address(state: DocumentState, start: int, recipient: str) -> None:
    """Set the recipient of the unaddressed messages from index ``start`` on."""
    state.messages[start:] = [
        replace(m, recipient=recipient) if m.recipient == NEXT_AGENT else m
        for m in state.messages[start:]
    ]


def _span_attributes(metrics: RunMetrics) -> dict[str, Any]:
    """The run metrics put on the run's trace span."""
    return {
        "agx.pages": metrics["pages"]["total"],
        "agx.fields_extracted": metrics["review"]["fields_extracted"],
        "agx.fields_flagged": metrics["review"]["fields_flagged"],
        "agx.not_flagged_rate": metrics["review"]["not_flagged_rate"],
        "agx.cost_usd": metrics["cost"]["usd"],
        "gen_ai.usage.input_tokens": metrics["cost"]["input_tokens"],
        "gen_ai.usage.output_tokens": metrics["cost"]["output_tokens"],
    }
