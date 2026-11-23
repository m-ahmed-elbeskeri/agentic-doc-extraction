"""Runs the eval suite: extract every case, score against golden, apply quality gates."""

from __future__ import annotations

import copy
import json
import logging
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from agentic_extractor.config import MAX_EVAL_REPEATS, PipelineConfig, Settings
from agentic_extractor.core.schema import validate_document
from agentic_extractor.core.state import RunStopped
from agentic_extractor.errors import USER_MISTAKES, ConfigError, MissingFile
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
from agentic_extractor.metrics import not_flagged_rate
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
    # Every repeat of the case, in order, when it ran more than once (one_of_repeats); this
    # result is then the one shown (the worst by F1) and its failures are every repeat's.
    repeat_results: list[CaseResult] = field(default_factory=list)
    shown_repeat: int = 1  # which repeat (1-based) the fields and metrics above are
    outputs: dict[str, str] = field(default_factory=dict)  # its files, under the run folder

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
            **self.repeats_dict(),
        }

    def repeat_record(self, number: int) -> dict[str, Any]:
        """One repeat's own figures and verdict, as ``per_repeat`` lists them."""
        return {
            "repeat": number,
            "passed": self.passed,
            "failures": self.failures,
            "regressions": self.regressions,
            "metrics": self.score.metrics(),
            "review_quality": self.review_quality,
            "cost": (self.ops or {}).get("cost") or {},
            "elapsed_s": round(self.elapsed_s, 2),
            "outputs": self.outputs,
        }

    def repeats_dict(self) -> dict[str, Any]:
        """``repeats`` (how many times the case ran), ``shown_repeat``, ``per_repeat`` (each
        repeat's figures) and ``summary`` (their mean, min and max, and how many repeats got
        every critical field right). One run is one repeat, so the keys are always there."""
        runs = self.repeat_results or [self]
        return {
            "repeats": len(runs),
            "shown_repeat": self.shown_repeat,
            "per_repeat": [r.repeat_record(i) for i, r in enumerate(runs, 1)],
            "summary": repeat_summary(runs),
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


def _spread(values: list[float | int | None]) -> dict[str, float] | None:
    """Mean, min and max of the values a repeat had (None: no repeat had one)."""
    present = [float(v) for v in values if v is not None]
    if not present:
        return None
    return {
        "mean": round(sum(present) / len(present), 4),
        "min": round(min(present), 4),
        "max": round(max(present), 4),
    }


def repeat_summary(runs: list[CaseResult]) -> dict[str, Any]:
    """What a case's repeats add up to: each figure's mean, min and max; ``all_critical_right``,
    the number of repeats with every critical field right; ``identical``, whether every repeat
    gave the same output and figures (as offline and the hand-off replays always do)."""
    review = [(r.ops or {}).get("review") or {} for r in runs]
    cost = [(r.ops or {}).get("cost") or {} for r in runs]
    first = runs[0]
    return {
        "f1": _spread([r.score.f1 for r in runs]),
        "critical_accuracy": _spread([r.score.critical_accuracy for r in runs]),
        "silent_errors": _spread([r.review_quality.get("silent_errors") for r in runs]),
        "silent_critical_errors": _spread(
            [r.review_quality.get("silent_critical_errors") for r in runs]
        ),
        "not_flagged": _spread([not_flagged_rate(v) for v in review]),
        "usd": _spread([c.get("usd") for c in cost]),
        "elapsed_s": _spread([r.elapsed_s for r in runs]),
        "all_critical_right": sum(1 for r in runs if r.score.critical_accuracy == 1.0),
        "passed": sum(1 for r in runs if r.passed),
        "identical": all(
            r.output == first.output and r.score.metrics() == first.score.metrics() for r in runs
        ),
    }


def one_of_repeats(runs: list[CaseResult]) -> CaseResult:
    """The result a case's repeats are shown as: the worst repeat by F1 (then by critical
    accuracy, then by silent errors; the first of equals), carrying every repeat. It passes
    only if every repeat passed: its failures are each failing repeat's, named by number."""
    if len(runs) == 1:
        return runs[0]

    def badness(item: tuple[int, CaseResult]) -> tuple[float, float, int, int]:
        number, r = item
        silent = r.review_quality.get("silent_errors") or 0
        return (r.score.f1, r.score.critical_accuracy, -silent, number)

    number, shown = min(enumerate(runs, 1), key=badness)
    combined = copy.copy(shown)
    combined.repeat_results = runs
    combined.shown_repeat = number
    combined.failures = [f"repeat {i}: {f}" for i, r in enumerate(runs, 1) for f in r.failures]
    combined.regressions = [
        f"repeat {i}: {g}" for i, r in enumerate(runs, 1) for g in r.regressions
    ]
    return combined


def load_baseline(path: str | Path | None) -> dict[str, dict[str, str]]:
    """``{case_id: {path: status}}`` from a previous ``SuiteResult.to_dict()`` dump.

    No path: no regression check. A path that does not exist is a mistake (a renamed baseline
    would otherwise switch CI's check off without a word): :class:`MissingFile`.
    """
    if not path:
        return {}
    if not Path(path).is_file():
        raise MissingFile(f"baseline {path} does not exist")
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return {c["id"]: {f["path"]: f["status"] for f in c["fields"]} for c in data["cases"]}
    except (ValueError, KeyError, TypeError) as exc:  # not JSON, or not an eval's results
        raise ConfigError(
            f"baseline {path} is not an eval's results ({type(exc).__name__}: {exc})"
        ) from exc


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
                result.regressions = _regressions(result.score, baseline[case.id])
            runs.append(result)
        results.append(one_of_repeats(runs))
    return SuiteResult(suite, strategy, results, _run_config(settings, strategy, repeats))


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
    _apply_gates(result, case, ran, pipeline.settings.profile.gate if ran == strategy else None)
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


def _regressions(score: CaseScore, baseline: dict[str, str]) -> list[str]:
    """Fields the baseline got right that this run does not."""
    return [
        f"{f.path}: was correct in baseline, now {f.status.value}"
        for f in score.fields
        if baseline.get(f.path) == Status.CORRECT.value and f.status != Status.CORRECT
    ]


OUTPUT_PATTERNS = ("*.output.json", "*.report.json")


def clear_outputs(outputs_dir: Path) -> None:
    """Remove the case files an earlier run left in ``outputs_dir`` (a reused ``--out-dir``):
    a case report of a repeat this run does not make must not be served as this run's. Only
    the files a run writes there are removed."""
    for pattern in OUTPUT_PATTERNS:
        for stale in outputs_dir.glob(pattern):
            stale.unlink(missing_ok=True)


def _write_outputs(
    outputs_dir: Path, name: str, document: dict[str, Any], report: Mapping[str, Any]
) -> dict[str, str]:
    """The case's output JSON and full extraction report, for the Runs page and debugging;
    their paths under the run folder."""
    write_json_atomic(outputs_dir / f"{name}.output.json", document, indent=2)
    write_json_atomic(outputs_dir / f"{name}.report.json", report, indent=2, default=str)
    folder = outputs_dir.name
    return {"output": f"{folder}/{name}.output.json", "report": f"{folder}/{name}.report.json"}


# A run report's parts that change from one run of the same reading to the next: how long it
# took. Two repeats equal without them read the document the same way.
TIMING_KEYS = ("timings_s",)


def reading_of(report: Mapping[str, Any]) -> dict[str, Any]:
    """``report`` without its timings (the run's elapsed time, each agent's, the latency)."""
    out = {k: v for k, v in report.items() if k not in TIMING_KEYS}
    out["summary"] = {k: v for k, v in (report.get("summary") or {}).items() if k != "elapsed_s"}
    out["metrics"] = {k: v for k, v in (report.get("metrics") or {}).items() if k != "latency"}
    back: dict[str, Any] = json.loads(json.dumps(out, default=str))  # as read from the file
    return back


@dataclass(slots=True)
class KeptReading:
    """A repeat's files and what they hold, so a later repeat that read the same is not
    written again (offline and hand-off repeats always read the same)."""

    document: dict[str, Any]
    reading: dict[str, Any]
    outputs: dict[str, str]


def keep_outputs(
    outputs_dir: Path,
    name: str,
    document: dict[str, Any],
    report: Mapping[str, Any],
    kept: list[KeptReading],
) -> dict[str, str]:
    """The repeat's files under the run folder: an earlier repeat's in ``kept`` when this one
    has the same output and a report that differs only in its timings (its own times are in
    ``per_repeat``), else its own, written and added to ``kept``."""
    reading = reading_of(report)
    for earlier in kept:
        if earlier.document == document and earlier.reading == reading:
            return dict(earlier.outputs)
    outputs = _write_outputs(outputs_dir, name, document, report)
    kept.append(KeptReading(json.loads(json.dumps(document, default=str)), reading, outputs))
    return outputs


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
    not_flagged = not_flagged_rate(result.ops.get("review") or {})
    if (
        gate.min_not_flagged is not None
        and not_flagged is not None
        and not_flagged < gate.min_not_flagged
    ):
        result.failures.append(
            f"fields not flagged {not_flagged:.3f} < min_not_flagged {gate.min_not_flagged:.2f}"
        )
