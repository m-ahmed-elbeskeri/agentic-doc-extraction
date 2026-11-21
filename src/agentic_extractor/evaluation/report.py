"""Human-readable (Markdown) and machine-readable (JSON) eval reports."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from agentic_extractor.evaluation.compare import Status
from agentic_extractor.evaluation.runner import SuiteResult

_LABEL = {
    Status.CORRECT: "correct",
    Status.WRONG: "**wrong**",
    Status.MISSING: "**missing**",
    Status.UNEXPECTED: "**unexpected**",
}


def _fmt(value: Any) -> str:
    if value is None:
        return "—"
    text = json.dumps(value) if not isinstance(value, str) else value
    return text.replace("|", "\\|")


def to_markdown(result: SuiteResult, *, show_correct: bool = True) -> str:
    verdict = "PASSED" if result.passed else "FAILED"
    lines = [
        f"## Extraction eval — `{result.suite.name}` — strategy `{result.strategy}` — {verdict}",
        "",
        "| case | F1 | precision | recall | critical acc. | char sim. | correct / expected"
        " | schema | time | gate |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for case in result.cases:
        m = case.score.metrics()
        lines.append(
            f"| `{case.case.id}` | **{m['f1']:.3f}** | {m['precision']:.3f} | {m['recall']:.3f} | "
            f"{m['critical_accuracy']:.3f} | {m['mean_char_similarity']:.3f} | "
            f"{m['correct']} / {m['expected_fields']} | "
            f"{'valid' if not case.schema_errors else f'{len(case.schema_errors)} errors'} | "
            f"{case.elapsed_s:.1f}s | {'pass' if case.passed else 'FAIL'} |"
        )
    ops_cases = [c for c in result.cases if c.ops and c.review_quality]
    ops_lines: list[str] = [
        "",
        "| case | time | s / page | model cost | per 1,000 docs | straight-through |"
        " errors flagged | silent errors | flag precision |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for case in ops_cases:
        lat, cost, rev = case.ops["latency"], case.ops["cost"], case.ops["review"]
        rq = case.review_quality
        usd = (
            "unpriced"
            if cost["usd"] is None
            else "$0"
            if cost["usd"] == 0
            else f"${cost['usd']:.4f}"
        )
        approx = "≈" if cost.get("estimated") and cost["usd"] else ""
        thousand = (
            "unpriced"
            if cost["usd"] is None
            else "$0"
            if cost["usd"] == 0
            else f"{approx}${cost['usd'] * 1000:,.2f}"
        )
        usd = f"{approx}{usd}" if usd.startswith("$") and usd != "$0" else usd
        ops_lines.append(
            f"| `{case.case.id}` | {lat['total_s']:.1f}s | {lat['per_page_s'] or 0:.1f}s | "
            f"{usd} | {thousand} | "
            f"{(rev['straight_through_rate'] or 0):.0%} | "
            f"{rq['errors_flagged']} / {rq['errors']} | {rq['silent_errors']} | "
            f"{rq['flag_precision']:.0%} |"
        )
    ops_lines += [
        "",
        "Straight-through = extracted fields with no error, warning or low-confidence flag. "
        "Silent errors = wrong, missing or unexpected fields nobody is asked to check.",
    ]
    if ops_cases:
        lines += ops_lines
    for case in result.cases:
        lines += ["", f"### `{case.case.id}` — {case.case.description}", ""]
        for failure in case.failures:
            lines.append(f"- gate failed: {failure}")
        for reg in case.regressions:
            lines.append(f"- regression: {reg}")
        if case.vlm_usage:
            for agent, usage in case.vlm_usage.items():
                lines.append(
                    f"- VLM `{agent}`: {usage['requests']} request(s) ({usage['cached']} cached), "
                    f"{usage['input_tokens']} in / {usage['output_tokens']} out tokens, "
                    f"model `{usage['model']}`"
                )
        rows = [f for f in case.score.fields if show_correct or f.status != Status.CORRECT]
        if rows:
            lines += ["", "| field | expected | predicted | result |", "|---|---|---|---|"]
            for f in rows:
                crit = " (critical)" if f.critical else ""
                lines.append(
                    f"| `{f.path}`{crit} | {_fmt(f.expected)} | {_fmt(f.predicted)} | "
                    f"{_LABEL[f.status]} |"
                )
    lines += ["", "(critical) = identity, money-movement or consent field."]
    return "\n".join(lines) + "\n"


def write_reports(result: SuiteResult, out_dir: Path) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / "eval_results.json"
    md_path = out_dir / "eval_report.md"
    json_path.write_text(json.dumps(result.to_dict(), indent=2, default=str), encoding="utf-8")
    md_path.write_text(to_markdown(result), encoding="utf-8")
    return json_path, md_path
