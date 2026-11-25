"""Runs the eval suite: extract every case, score against golden, apply quality gates.

The results are in ``results.py``, a case's repeats in ``repeats.py``, its files in
``outputs.py`` and the gates in ``gates.py``."""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from agentic_extractor.config import MAX_EVAL_REPEATS, PipelineConfig, Settings
from agentic_extractor.core.schema import validate_document
from agentic_extractor.core.state import RunStopped
from agentic_extractor.environment import project_root
from agentic_extractor.errors import USER_MISTAKES, ConfigError
from agentic_extractor.evaluation.compare import compare_documents, field_kinds, review_quality
from agentic_extractor.evaluation.gates import apply_gates, regressions
from agentic_extractor.evaluation.outputs import KeptReading, clear_outputs, keep_outputs
from agentic_extractor.evaluation.repeats import one_of_repeats
from agentic_extractor.evaluation.results import CaseResult, Provenance, SuiteResult
from agentic_extractor.evaluation.suite import Case, Suite
from agentic_extractor.folders import shown_paths
from agentic_extractor.forms import form_contract, load_template
from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult
from agentic_extractor.tracing import span, tracing

log = logging.getLogger(__name__)

PipelineFactory = Callable[[Settings], ExtractionPipeline]


class UnknownCases(ValueError):
    """``case_ids`` named cases the suite does not have (a typo would otherwise pass)."""


def with_suite_form(suite: Suite, settings: Settings) -> Settings:
    """``settings`` reading the suite's form (its ``template:``), if it names one: a copy.
    A profile that names another form itself is a :class:`ConfigError`, never silently
    overridden either way. A profile that names the default form (as configs/default.yaml
    writes out every default) has not chosen one."""
    if not suite.template:
        return settings
    wanted = load_template(suite.template).id
    default = PipelineConfig.model_fields["template"].default
    pipeline = settings.pipeline
    if "template" in pipeline.model_fields_set and pipeline.template != default:
        chosen = load_template(settings.pipeline.template).id
        if chosen != wanted:
            raise ConfigError(
                f"dataset {suite.name!r} is of the form {wanted!r}, but the profile reads "
                f"{chosen!r} (pipeline.template): leave pipeline.template out, or use its form"
            )
    out = settings.model_copy(deep=True)
    out.pipeline.template = suite.template
    return out


def run_suite(
    suite: Suite,
    settings: Settings,
    *,
    case_ids: list[str] | None = None,
    baseline: dict[str, dict[str, str]] | None = None,
    pipeline_factory: PipelineFactory | None = None,
    outputs_dir: Path | None = None,
    stop: threading.Event | None = None,
    progress: Callable[[str], None] | None = None,
    repeats: int = 1,
) -> SuiteResult:
    """Extract and score every case (or only ``case_ids``) and apply the quality gates.

    A case whose extraction raises is recorded as a failed case; the others still run. Setting
    ``stop`` ends the run (with :class:`RunStopped`) before the next case or agent; ``progress``
    hears which case is running.

    ``repeats`` runs each case that many times (1 to :data:`MAX_EVAL_REPEATS`), each repeat held to
    the gate on its own: a model answers differently from run to run, and one form is a small
    sample. With more than one, the response cache is off, so every repeat asks the model
    again (the hand-off provider replays its recorded answers, so its repeats are identical,
    as offline runs are). See :func:`one_of_repeats` for what the case then shows.
    """
    if not 1 <= repeats <= MAX_EVAL_REPEATS:
        raise ValueError(f"repeats must be 1 to {MAX_EVAL_REPEATS}, not {repeats}")
    settings = with_suite_form(suite, settings)
    if repeats > 1:  # a cached answer would make every repeat after the first the same
        settings = settings.model_copy(deep=True)
        settings.vlm.cache_dir = None
    known = [c.id for c in suite.cases]
    if unknown := [i for i in case_ids or [] if i not in known]:
        raise UnknownCases(
            f"unknown case(s) {', '.join(unknown)} in suite {suite.name!r} "
            f"(it has: {', '.join(known)})"
        )
    suite.check_files(case_ids or None)  # a missing PDF or label: before any extraction
    if outputs_dir is not None:
        clear_outputs(outputs_dir)
    pipeline = (pipeline_factory or ExtractionPipeline)(settings)
    strategy = pipeline.resolve_strategy()
    results: list[CaseResult] = []
    chosen = [c for c in suite.cases if not case_ids or c.id in case_ids]
    for number, case in enumerate(chosen, 1):
        runs: list[CaseResult] = []
        kept: list[KeptReading] = []  # this case's files so far, for repeats that read the same
        for repeat in range(1, repeats + 1):
            if stop is not None and stop.is_set():
                raise RunStopped(f"stopped before case {case.id}")
            log.info("eval case %s (%s) with strategy=%s", case.id, case.input.name, strategy)
            if progress is not None:
                again = f" (repeat {repeat} of {repeats})" if repeats > 1 else ""
                progress(f"case {number} of {len(chosen)}: {case.id}{again}")
            name = case.id if repeats == 1 else f"{case.id}.r{repeat}"
            try:
                result = _run_case(pipeline, suite, case, strategy, outputs_dir, stop, name, kept)
            except RunStopped:
                raise
            except USER_MISTAKES:
                # A setup mistake (a key the provider refuses, a profile, a form): every case
                # would fail the same way, so the run stops with the one error.
                raise
            except Exception as exc:  # one broken case must not hide the others' results
                log.exception("eval case %s failed", case.id)
                result = _failed_case(suite, settings, case, strategy, exc)
            if baseline and case.id in baseline:
                result.regressions = regressions(result.score, baseline[case.id])
            runs.append(result)
        results.append(one_of_repeats(runs))
    # The settings as the run used them, its folders named relative to the project: the same
    # settings on another machine (or in another checkout) give the same digest.
    used = shown_paths(settings.model_dump(mode="json"), project_root())
    provenance = Provenance.of_run(json.dumps(used, sort_keys=True), suite)
    return SuiteResult(
        suite, strategy, results, _run_config(settings, strategy, repeats), provenance
    )


def _run_case(
    pipeline: ExtractionPipeline,
    suite: Suite,
    case: Case,
    strategy: str,
    outputs_dir: Path | None,
    stop: threading.Event | None = None,
    name: str | None = None,
    kept: list[KeptReading] | None = None,
) -> CaseResult:
    """One extraction of ``case``, scored and gated; its files are ``outputs_dir/<name>.*``,
    or an earlier repeat's in ``kept`` when this one read the document the same way."""
    with (
        tracing(pipeline.settings.tracing),
        span(
            f"eval {case.id}",
            "EVALUATOR",
            **{"agx.case": case.id, "agx.suite": suite.name, "agx.strategy": strategy},
        ) as case_span,
    ):
        extraction: ExtractionResult = pipeline.run(case.input, stop=stop)
        golden = json.loads(case.golden.read_text(encoding="utf-8"))
        score = compare_documents(
            golden,
            extraction.document,
            suite.critical_for(extraction.state.form),
            kinds=field_kinds(extraction.state.template),
        )
        for key, value in score.metrics().items():
            if isinstance(value, int | float):
                case_span.set_attribute(f"eval.{key}", value)
    report = extraction.report()
    # What ran, which is what is gated: an `auto` run whose provider refused the key ends as a
    # rules run, and is held to the rules gate, never to the one its profile claims.
    ran = extraction.state.strategy
    result = CaseResult(
        case=case,
        strategy=ran,
        score=score,
        schema_errors=[
            f"{i.path or '$'}: {i.message}"
            for i in validate_document(extraction.document, extraction.state.form.schema)
        ],
        elapsed_s=extraction.elapsed_s,
        issue_counts=report["summary"]["issues"],
        output=extraction.document,
        vlm_usage=report["vlm_usage"],
        ops=report["metrics"],
        trace=report["trace"],
        review_quality=review_quality(
            score.fields, score.as_scored(report["metrics"]["review"]["flagged_paths"])
        ),
    )
    apply_gates(result, case, ran, pipeline.settings.profile.gate if ran == strategy else None)
    if ran != strategy:
        result.failures.append(
            f"planned as {strategy} but fell back to {ran}: the model provider refused the "
            "request, so nothing was reviewed (see the VLM_REVIEW_FAILED warning)"
        )
    if outputs_dir:
        result.outputs = keep_outputs(
            outputs_dir, name or case.id, extraction.document, report, [] if kept is None else kept
        )
    return result


def _failed_case(
    suite: Suite, settings: Settings, case: Case, strategy: str, exc: Exception
) -> CaseResult:
    """A case whose extraction raised: scored as an empty document, and failed. Its critical
    fields are the ones a run would have scored (none extracted, so none right)."""
    try:
        golden = json.loads(case.golden.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        golden = {}
    try:
        critical = suite.critical_for(form_contract(load_template(settings.pipeline.template).id))
    except Exception:  # the form itself is what failed: then every field counts as critical
        critical = suite.critical_fields or ["*"]
    result = CaseResult(
        case=case,
        strategy=strategy,
        score=compare_documents(golden, {}, critical, kinds={}),  # nothing
        schema_errors=["no output: the extraction failed"],
        elapsed_s=0.0,
        issue_counts={},
        output={},
        failures=[f"extraction failed: {type(exc).__name__}: {exc}"],
    )
    # Held to the gate it would have had, so the run reads FAILED, not NOT GATED.
    found = case.gate_for(settings.profile.gate, strategy)
    if found is not None:
        result.gate, result.thresholds = found
    return result


def _run_config(settings: Settings, strategy: str, repeats: int = 1) -> dict[str, Any]:
    """What the run used, as the reports and the Runs page show it."""
    vision = strategy != "rules"
    return {
        "name": settings.profile.name,
        "description": settings.profile.description,
        "strategy": strategy,
        "gate": settings.profile.gate or strategy,
        "provider": settings.vlm.provider,
        "model": settings.vlm.model if vision else None,
        "effort": settings.vlm.effort if vision else None,
        "tracing": settings.tracing.enabled,
        "repeats": repeats,
    }
