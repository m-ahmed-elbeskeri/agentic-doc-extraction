"""Runs the eval suite: extract every case, score against golden, apply quality gates."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from agentic_extractor.config import Settings
from agentic_extractor.evaluation.compare import CaseScore, Status, compare_documents
from agentic_extractor.evaluation.suite import Case, Suite
from agentic_extractor.metrics import review_quality
from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult
from agentic_extractor.schema import validate_document
from agentic_extractor.tracing import configure_tracing, flush, span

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
    vlm_usage: dict[str, Any] = field(default_factory=dict)
    ops: dict[str, Any] = field(default_factory=dict)
    review_quality: dict[str, Any] = field(default_factory=dict)
    trace: dict[str, Any] = field(default_factory=dict)

    @property
    def passed(self) -> bool:
        return not self.failures and not self.regressions

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.case.id,
            "input": self.case.input.name,
            "strategy": self.strategy,
            "passed": self.passed,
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
        return all(c.passed for c in self.cases)

    def to_dict(self) -> dict[str, Any]:
        return {
            "suite": self.suite.name,
            "strategy": self.strategy,
            "config": self.config,
            "passed": self.passed,
            "cases": [c.to_dict() for c in self.cases],
        }


def load_baseline(path: str | Path | None) -> dict[str, dict[str, str]]:
    """``{case_id: {path: status}}`` from a previous ``SuiteResult.to_dict()`` dump."""
    if not path or not Path(path).exists():
        return {}
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return {case["id"]: {f["path"]: f["status"] for f in case["fields"]} for case in data["cases"]}


def run_suite(
    suite: Suite,
    settings: Settings,
    *,
    case_ids: list[str] | None = None,
    baseline: dict[str, dict[str, str]] | None = None,
    pipeline_factory: PipelineFactory | None = None,
    outputs_dir: Path | None = None,
) -> SuiteResult:
    factory = pipeline_factory or ExtractionPipeline
    pipeline = factory(settings)
    strategy = pipeline.resolve_strategy()
    results: list[CaseResult] = []
    for case in suite.cases:
        if case_ids and case.id not in case_ids:
            continue
        log.info("eval case %s (%s) with strategy=%s", case.id, case.input.name, strategy)
        configure_tracing(settings.tracing)
        with span(
            f"eval {case.id}",
            "EVALUATOR",
            **{"agx.case": case.id, "agx.suite": suite.name, "agx.strategy": strategy},
        ) as case_span:
            extraction: ExtractionResult = pipeline.run(case.input)
            golden = json.loads(case.golden.read_text(encoding="utf-8"))
            score = compare_documents(golden, extraction.document, suite.critical_fields)
            for key, value in score.metrics().items():
                if isinstance(value, int | float):
                    case_span.set_attribute(f"eval.{key}", value)
        flush()
        schema_errors = [
            f"{i.path or '$'}: {i.message}" for i in validate_document(extraction.document)
        ]
        report = extraction.report()
        result = CaseResult(
            case=case,
            strategy=strategy,
            score=score,
            schema_errors=schema_errors,
            elapsed_s=extraction.elapsed_s,
            issue_counts=report["summary"]["issues"],
            output=extraction.document,
            vlm_usage=report["vlm_usage"],
            ops=report["metrics"],
            trace=report["trace"],
            review_quality=review_quality(
                score.fields, report["metrics"]["review"]["flagged_paths"]
            ),
        )
        _apply_gates(result, case, strategy)
        if baseline and case.id in baseline:
            result.regressions = [
                f"{path}: was correct in baseline, now {f.status.value}"
                for f in score.fields
                for path in [f.path]
                if baseline[case.id].get(path) == Status.CORRECT.value
                and f.status != Status.CORRECT
            ]
        if outputs_dir:
            outputs_dir.mkdir(parents=True, exist_ok=True)
            (outputs_dir / f"{case.id}.output.json").write_text(
                json.dumps(extraction.document, indent=2), encoding="utf-8"
            )
            (outputs_dir / f"{case.id}.report.json").write_text(
                json.dumps(report, indent=2, default=str), encoding="utf-8"
            )
        results.append(result)
    config = {
        "name": settings.profile.name,
        "description": settings.profile.description,
        "strategy": strategy,
        "provider": settings.vlm.provider,
        "model": settings.vlm.model if strategy != "rules" else None,
        "effort": settings.vlm.effort if strategy != "rules" else None,
        "tracing": settings.tracing.enabled,
    }
    return SuiteResult(suite, strategy, results, config)


def _apply_gates(result: CaseResult, case: Case, strategy: str) -> None:
    gate = case.thresholds_for(strategy)
    f1, crit = result.score.f1, result.score.critical_accuracy
    if f1 < gate.min_f1:
        result.failures.append(f"f1 {f1:.3f} < min_f1 {gate.min_f1:.3f}")
    if crit < gate.min_critical_accuracy:
        result.failures.append(
            f"critical_accuracy {crit:.3f} < min_critical_accuracy {gate.min_critical_accuracy:.3f}"
        )
    if gate.require_schema_valid and result.schema_errors:
        result.failures.append(f"{len(result.schema_errors)} schema error(s)")
