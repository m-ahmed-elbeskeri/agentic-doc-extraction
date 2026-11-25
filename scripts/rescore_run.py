"""Score a saved eval run again with the current scoring, without running anything again.

    uv run python scripts/rescore_run.py evals/reports/live-cascade-haiku-opus [more runs...]
    uv run python scripts/rescore_run.py RUN --suite evals/heldout.yaml

A run folder keeps every repeat's output and extraction report (the files each repeat's
record in ``per_repeat`` names). This reads them back with the golden files, scores
each again (``compare_documents``, ``review_quality``), holds each repeat to its gate in the
suite as it is now, picks the case's shown repeat again, and rewrites the run's
``eval_results.json`` and ``eval_report.md`` in place, with the run's own settings and costs as
they were. No model is called and no OCR is run: what the models answered stays what it was;
only how it is scored changes. Use it after a change to the scoring or the gates, so the kept
runs (the live ones cost money) say what the current code says about them.

It also does what a run now does with repeats that read the document the same way (the same
output, a report differing only in its timings): points them at one set of files, and removes
the copies (and a repeated case's old copy of its shown repeat).

The suite is the one whose name the run recorded (``dataset_name``), looked for in ``evals/``;
``--suite`` names it otherwise. Prints each case's critical accuracy, the repeats with every
critical field right and the silent errors in critical fields, before and after.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from agentic_extractor.core.schema import validate_document
from agentic_extractor.evaluation.compare import compare_documents, field_kinds, review_quality
from agentic_extractor.evaluation.gates import apply_gates
from agentic_extractor.evaluation.outputs import KeptReading, reading_of
from agentic_extractor.evaluation.repeats import one_of_repeats
from agentic_extractor.evaluation.report import write_reports
from agentic_extractor.evaluation.results import (
    CaseResult,
    EvalResults,
    Provenance,
    RepeatRecord,
    SavedCase,
    SuiteResult,
    load_results,
)
from agentic_extractor.evaluation.suite import Case, Suite
from agentic_extractor.forms import form_contract, load_template

ROOT = Path(__file__).resolve().parents[1]


def find_suite(name: str) -> Path:
    """The suite file in evals/ whose ``name:`` is ``name``."""
    found = [p for p in sorted((ROOT / "evals").glob("*.yaml")) if _suite_name(p) == name]
    if not found:
        raise SystemExit(f"no suite named {name!r} in evals/: pass --suite")
    return found[0]


def _suite_name(path: Path) -> str | None:
    try:
        return Suite.load(path).name
    except (OSError, ValueError):  # not a suite file (ConfigError is a ValueError)
        return None


def rescore_repeat(
    run_dir: Path, suite: Suite, case: Case, record: RepeatRecord, gate: str, strategy: str
) -> CaseResult:
    """One repeat scored again from its saved files, and held to the case's gate."""
    outputs = record.outputs
    document = json.loads((run_dir / outputs["output"]).read_text(encoding="utf-8"))
    report = json.loads((run_dir / outputs["report"]).read_text(encoding="utf-8"))
    template = load_template(report["template"])
    form = form_contract(template.id)
    golden = json.loads(case.golden.read_text(encoding="utf-8"))
    score = compare_documents(
        golden, document, suite.critical_for(form), kinds=field_kinds(template)
    )
    result = CaseResult(
        case=case,
        strategy=report["strategy"],
        score=score,
        schema_errors=[
            f"{i.path or '$'}: {i.message}" for i in validate_document(document, form.schema)
        ],
        elapsed_s=record.elapsed_s,
        issue_counts=report["summary"]["issues"],
        output=document,
        vlm_usage=report.get("vlm_usage") or {},
        ops=report["metrics"],
        trace=report.get("trace") or {},
        review_quality=review_quality(
            score.fields, score.as_scored(report["metrics"]["review"]["flagged_paths"])
        ),
        outputs=dict(outputs),
    )
    ran = report["strategy"]
    apply_gates(result, case, ran, gate if ran == strategy else None)
    result.regressions = list(record.regressions)  # as the run was compared
    return result


def share_identical(run_dir: Path, runs: list[CaseResult]) -> None:
    """Point each repeat that read the document as an earlier one did (the same output, a
    report that differs only in its timings) at that repeat's files, as a run now writes them."""
    kept: list[KeptReading] = []
    for run in runs:
        report = json.loads((run_dir / run.outputs["report"]).read_text(encoding="utf-8"))
        reading = reading_of(report)
        same = next((k for k in kept if k.document == run.output and k.reading == reading), None)
        if same is not None:
            run.outputs = dict(same.outputs)
        else:
            kept.append(KeptReading(run.output, reading, dict(run.outputs)))


def remove_unused(run_dir: Path, after_results: EvalResults) -> int:
    """Delete the run's case files no repeat names any more (copies of a repeat that read the
    same, and a repeated case's old copy of its shown repeat); how many."""
    named = {
        (run_dir / path).resolve()
        for case in after_results.cases
        for record in case.per_repeat
        for path in record.outputs.values()
    }
    repeated = {c.id for c in after_results.cases if c.repeats > 1}
    removed = 0
    for path in sorted((run_dir / "outputs").glob("*.json")):
        case_id = path.name.split(".")[0]
        if case_id in repeated and path.resolve() not in named:
            path.unlink()
            removed += 1
    return removed


def headline(case: SavedCase) -> tuple[Any, Any, Any]:
    summary = case.summary
    crit = (
        summary.critical_accuracy.mean
        if summary.critical_accuracy is not None
        else case.metrics["critical_accuracy"]
    )
    silent = summary.silent_critical_errors.max if summary.silent_critical_errors else None
    return crit, summary.all_critical_right, silent


def rescore(run_dir: Path, suite_path: Path | None) -> None:
    results_file = run_dir / "eval_results.json"
    before = load_results(results_file)
    suite = Suite.load(suite_path or find_suite(before.dataset_name))
    by_id = {c.id: c for c in suite.cases}
    config = before.config
    strategy = before.strategy
    gate = config.get("gate") or strategy
    cases: list[CaseResult] = []
    for saved in before.cases:
        case = by_id[saved.id]
        runs = [rescore_repeat(run_dir, suite, case, r, gate, strategy) for r in saved.per_repeat]
        if len(runs) > 1:
            share_identical(run_dir, runs)
        cases.append(one_of_repeats(runs))
    result = SuiteResult(suite, strategy, cases, config, Provenance.of(before))  # as it was
    write_reports(result, run_dir)
    removed = remove_unused(run_dir, after_results=result.results())
    if removed:
        print(f"{run_dir.name}: {removed} file(s) another repeat's now stand for, removed")
    after = load_results(results_file)
    for old, new in zip(before.cases, after.cases, strict=True):
        was, now = headline(old), headline(new)
        mark = "" if was == now else "   CHANGED"
        print(
            f"{run_dir.name} {new.id}: critical accuracy (mean) {was[0]} -> {now[0]}; "
            f"all critical right {was[1]} -> {now[1]}; silent critical (max) {was[2]} -> "
            f"{now[2]}{mark}"
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("runs", nargs="+", type=Path, help="run folders (with eval_results.json)")
    parser.add_argument("--suite", type=Path, help="the run's suite file (default: by its name)")
    args = parser.parse_args(argv)
    for run in args.runs:
        rescore(run, args.suite)
    return 0


if __name__ == "__main__":
    sys.exit(main())
