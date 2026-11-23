"""Runs the eval suite: extract every case, score against golden, apply quality gates."""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from agentic_extractor.config import Settings
from agentic_extractor.core.schema import validate_document
from agentic_extractor.core.state import RunStopped
from agentic_extractor.evaluation.compare import (
    CaseScore,
    Status,
    compare_documents,
    field_kinds,
    review_quality,
)
from agentic_extractor.evaluation.suite import Case, Suite, Thresholds
from agentic_extractor.files import write_json_atomic
from agentic_extractor.forms import form_contract, load_template
from agentic_extractor.loading import ConfigError, MissingFile
from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult
from agentic_extractor.tracing import span, tracing

log = logging.getLogger(__name__)

PipelineFactory = Callable[[Settings], ExtractionPipeline]


@dataclass(slots=True)
class CaseResult:
    case: Case
    strategy: str
    score: CaseScore
    schema_errors: list[str]
    elapsed_s: float
    issue_counts: dict[str, int]
    output: dict[str, Any]
    failures: list[str] = field(default_factory=list)
    regressions: list[str] = field(default_factory=list)
    vlm_usage: Mapping[str, Any] = field(default_factory=dict)  # by agent: shapes.ModelUsage
    ops: Mapping[str, Any] = field(default_factory=dict)  # shapes.RunMetrics; empty if it failed
    review_quality: Mapping[str, Any] = field(default_factory=dict)  # shapes.ReviewQuality
    trace: Mapping[str, Any] = field(default_factory=dict)  # shapes.TraceRef
    gate: str | None = None  # the gate the case was held to; None: it has none for this run
    thresholds: Thresholds | None = None  # that gate's limits, as the run was judged by them

    @property
    def passed(self) -> bool:
        """Held to a gate, and met it, with no field regressed."""
        return self.gate is not None and not self.failures and not self.regressions

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.case.id,
            "input": self.case.input.name,
            "strategy": self.strategy,
            "passed": self.passed,
            "gate": self.gate,
            "thresholds": self.thresholds.model_dump() if self.thresholds else None,
            "failures": self.failures,
            "regressions": self.regressions,
            "metrics": self.score.metrics(),
            "schema_valid": not self.schema_errors,
            "schema_errors": self.schema_errors,
            "issue_counts": self.issue_counts,
            "elapsed_s": round(self.elapsed_s, 2),
            "vlm_usage": self.vlm_usage,
            "ops": self.ops,
            "review_quality": self.review_quality,
            "trace": self.trace,
            "fields": [f.to_dict() for f in self.score.fields],
        }


@dataclass(slots=True)
class SuiteResult:
    suite: Suite
    strategy: str
    cases: list[CaseResult]
    config: dict[str, Any] = field(default_factory=dict)

    @property
    def passed(self) -> bool:
        """Every case was held to a gate and met it (an ungated case is not a pass)."""
        return all(c.passed for c in self.cases)

    @property
    def gated(self) -> bool:
        """Whether every case was held to a gate (False: a verdict of NOT GATED)."""
        return all(c.gate is not None for c in self.cases)

    def to_dict(self) -> dict[str, Any]:
        return {
            "dataset_name": self.suite.name,
            "strategy": self.strategy,
            "config": self.config,
            "passed": self.passed,
            "gated": self.gated,
            "cases": [c.to_dict() for c in self.cases],
        }


def load_baseline(path: str | Path | None) -> dict[str, dict[str, str]]:
    """``{case_id: {path: status}}`` from a previous ``SuiteResult.to_dict()`` dump.

    No path: no regression check. A path that does not exist is a mistake (a renamed baseline
    would otherwise switch CI's check off without a word): :class:`MissingFile`.
    """
    if not path:
        return {}
    if not Path(path).is_file():
        raise MissingFile(f"baseline {path} does not exist")
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return {case["id"]: {f["path"]: f["status"] for f in case["fields"]} for case in data["cases"]}


class UnknownCases(ValueError):
    """``case_ids`` named cases the suite does not have (a typo would otherwise pass)."""


def with_suite_form(suite: Suite, settings: Settings) -> Settings:
    """``settings`` reading the suite's form (its ``template:``), if it names one: a copy.
    A profile that names another form itself is a :class:`ConfigError`, never silently
    overridden either way."""
    if not suite.template:
        return settings
    wanted = load_template(suite.template).id
    if "template" in settings.pipeline.model_fields_set:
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
) -> SuiteResult:
    """Extract and score every case (or only ``case_ids``) and apply the quality gates.

    A case whose extraction raises is recorded as a failed case; the others still run. Setting
    ``stop`` ends the run (with :class:`RunStopped`) before the next case or agent; ``progress``
    hears which case is running.
    """
    settings = with_suite_form(suite, settings)
    known = [c.id for c in suite.cases]
    if unknown := [i for i in case_ids or [] if i not in known]:
        raise UnknownCases(
            f"unknown case(s) {', '.join(unknown)} in suite {suite.name!r} "
            f"(it has: {', '.join(known)})"
        )
    pipeline = (pipeline_factory or ExtractionPipeline)(settings)
    strategy = pipeline.resolve_strategy()
    results: list[CaseResult] = []
    chosen = [c for c in suite.cases if not case_ids or c.id in case_ids]
    for number, case in enumerate(chosen, 1):
        if stop is not None and stop.is_set():
            raise RunStopped(f"stopped before case {case.id}")
        log.info("eval case %s (%s) with strategy=%s", case.id, case.input.name, strategy)
        if progress is not None:
            progress(f"case {number} of {len(chosen)}: {case.id}")
        try:
            result = _run_case(pipeline, suite, case, strategy, outputs_dir, stop)
        except RunStopped:
            raise
        except Exception as exc:  # one broken case must not hide the others' results
            log.exception("eval case %s failed", case.id)
            result = _failed_case(suite, settings, case, strategy, exc)
        if baseline and case.id in baseline:
            result.regressions = _regressions(result.score, baseline[case.id])
        results.append(result)
    return SuiteResult(suite, strategy, results, _run_config(settings, strategy))


def _run_case(
    pipeline: ExtractionPipeline,
    suite: Suite,
    case: Case,
    strategy: str,
    outputs_dir: Path | None,
    stop: threading.Event | None = None,
) -> CaseResult:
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
        review_quality=review_quality(score.fields, report["metrics"]["review"]["flagged_paths"]),
    )
    _apply_gates(result, case, ran, pipeline.settings.profile.gate if ran == strategy else None)
    if ran != strategy:
        result.failures.append(
            f"planned as {strategy} but fell back to {ran}: the model provider refused the "
            "request, so nothing was reviewed (see the VLM_REVIEW_FAILED warning)"
        )
    if outputs_dir:
        _write_outputs(outputs_dir, case.id, extraction.document, report)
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
    return CaseResult(
        case=case,
        strategy=strategy,
        score=compare_documents(golden, {}, critical, kinds={}),  # nothing
        schema_errors=[],
        elapsed_s=0.0,
        issue_counts={},
        output={},
        failures=[f"extraction failed: {type(exc).__name__}: {exc}"],
    )


def _regressions(score: CaseScore, baseline: dict[str, str]) -> list[str]:
    """Fields the baseline got right that this run does not."""
    return [
        f"{f.path}: was correct in baseline, now {f.status.value}"
        for f in score.fields
        if baseline.get(f.path) == Status.CORRECT.value and f.status != Status.CORRECT
    ]


def _write_outputs(
    outputs_dir: Path, case_id: str, document: dict[str, Any], report: Mapping[str, Any]
) -> None:
    """The case's output JSON and full extraction report, for the Runs page and debugging."""
    write_json_atomic(outputs_dir / f"{case_id}.output.json", document, indent=2)
    write_json_atomic(outputs_dir / f"{case_id}.report.json", report, indent=2, default=str)


def _run_config(settings: Settings, strategy: str) -> dict[str, Any]:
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
    }


def _apply_gates(result: CaseResult, case: Case, strategy: str, profile_gate: str | None) -> None:
    """Hold the case to its gate for the profile (``profile.gate``), else for the strategy.

    A case without that gate is not gated: it does not pass (the run's verdict is NOT GATED and
    the eval exits 1), so a run is never shown as passing a gate it was not held to.
    """
    result.gate, result.thresholds = None, None
    found = case.gate_for(profile_gate, strategy)
    if found is None:
        log.warning("case %s has no gate %r: not gated", case.id, profile_gate or strategy)
        return
    result.gate, gate = found
    result.thresholds = gate
    f1, crit = result.score.f1, result.score.critical_accuracy
    if f1 < gate.min_f1:
        result.failures.append(f"f1 {f1:.3f} < min_f1 {gate.min_f1:.3f}")
    if crit < gate.min_critical_accuracy:
        result.failures.append(
            f"critical_accuracy {crit:.3f} < min_critical_accuracy {gate.min_critical_accuracy:.3f}"
        )
    if gate.require_schema_valid and result.schema_errors:
        result.failures.append(f"{len(result.schema_errors)} schema error(s)")
    silent = result.review_quality.get("silent_errors")
    if (
        gate.max_silent_errors is not None
        and silent is not None
        and silent > gate.max_silent_errors
    ):
        result.failures.append(
            f"silent_errors {silent} > max_silent_errors {gate.max_silent_errors}"
        )
    silent_critical = result.review_quality.get("silent_critical_errors")
    if (
        gate.max_silent_critical is not None
        and silent_critical is not None
        and silent_critical > gate.max_silent_critical
    ):
        result.failures.append(
            f"silent errors in critical fields {silent_critical} > max_silent_critical "
            f"{gate.max_silent_critical}"
        )
    not_flagged = (result.ops.get("review") or {}).get("straight_through_rate")
    if (
        gate.min_not_flagged is not None
        and not_flagged is not None
        and not_flagged < gate.min_not_flagged
    ):
        result.failures.append(
            f"fields not flagged {not_flagged:.3f} < min_not_flagged {gate.min_not_flagged:.2f}"
        )
