"""Human-readable (Markdown) and machine-readable (JSON) eval reports."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from agentic_extractor.evaluation.compare import Status
from agentic_extractor.evaluation.repeats import repeat_summary
from agentic_extractor.evaluation.results import CaseResult, SuiteResult
from agentic_extractor.files import write_text_atomic
from agentic_extractor.metrics import not_flagged_rate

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


_SCORES_HEADER = [
    "| case | F1 | precision | recall | critical acc. | char sim. | correct / expected"
    " | schema | time | gate |",
    "|---|---|---|---|---|---|---|---|---|---|",
]
_OPS_HEADER = [
    "| case | time | s / page | model cost | per 1,000 docs | fields not flagged |"
    " needs a person | errors flagged | silent errors | flag precision |",
    "|---|---|---|---|---|---|---|---|---|---|",
]
_REPEATS_HEADER = [
    "| case | repeats | F1 mean (min-max) | critical acc. mean (min-max) | all critical right |"
    " silent errors mean (min-max) | fields not flagged mean (min-max) | cost mean | cost total"
    " | passed |",
    "|---|---|---|---|---|---|---|---|---|---|",
]
_REPEATS_LEGEND = (
    "Each case ran {n} times, each repeat held to the gate on its own: a case passes only if "
    "every repeat did. All critical right = repeats with every critical field right. Cost mean = "
    "one run of the case on average; cost total = all its repeats. The tables below show each "
    "case's worst repeat by F1."
)
_OPS_LEGEND = (
    "Fields not flagged = extracted fields with no error, warning or low-confidence flag. "
    "Needs a person = a blocking issue is left (advisory ones, such as names that look "
    "swapped as written, are noted but do not stop the document). "
    "Silent errors = wrong, missing or unexpected fields nobody is asked to check. "
    "Flag precision = of the flagged fields, the share that were wrong."
)


def to_markdown(result: SuiteResult, *, show_correct: bool = True) -> str:
    verdict = "PASSED" if result.passed else "FAILED" if result.gated else "NOT GATED"
    lines = [
        f"## Extraction eval — `{result.suite.name}` — strategy `{result.strategy}` — {verdict}",
        "",
        *_SCORES_HEADER,
        *(_score_row(case) for case in result.cases),
    ]
    repeated = [c for c in result.cases if len(c.repeat_results) > 1]
    if repeated:
        lines += ["", *_REPEATS_HEADER, *(_repeats_row(case) for case in repeated)]
        lines += ["", _REPEATS_LEGEND.format(n=len(repeated[0].repeat_results))]
        same = [f"`{c.case.id}`" for c in repeated if repeat_summary(c.repeat_results)["identical"]]
        if same:
            lines.append(
                f"All repeats of {', '.join(same)} gave the same output and figures (an offline "
                "run, or recorded hand-off answers, reads the same each time)."
            )
    ops_cases = [c for c in result.cases if c.ops and c.review_quality]
    if ops_cases:
        lines += ["", *_OPS_HEADER, *(_ops_row(case) for case in ops_cases), "", _OPS_LEGEND]
    for case in result.cases:
        lines += _case_section(case, show_correct=show_correct)
    lines += ["", "(critical) = identity, money-movement or consent field."]
    return "\n".join(lines) + "\n"


def _score_row(case: CaseResult) -> str:
    m = case.score.metrics()
    schema = "valid" if not case.schema_errors else f"{len(case.schema_errors)} errors"
    return (
        f"| `{case.case.id}` | **{m['f1']:.3f}** | {m['precision']:.3f} | {m['recall']:.3f} | "
        f"{m['critical_accuracy']:.3f} | {m['mean_char_similarity']:.3f} | "
        f"{m['correct']} / {m['expected_fields']} | {schema} | "
        f"{case.elapsed_s:.1f}s | {_verdict(case)} |"
    )


def _range(spread: dict[str, float] | None, spec: str) -> str:
    """``0.979 (0.936-1.000)``; one value when every repeat had it; ``—`` when none had one."""
    if spread is None:
        return "—"
    mean = format(spread["mean"], spec)
    if spread["min"] == spread["max"]:
        return mean
    return f"{mean} ({format(spread['min'], spec)}-{format(spread['max'], spec)})"


def _repeats_row(case: CaseResult) -> str:
    runs = case.repeat_results
    s = repeat_summary(runs)
    usd = s["usd"]
    cost = "unpriced" if usd is None else _fmt_usd(usd["mean"], False, ".4f")
    each = [(r.ops or {}).get("cost", {}).get("usd") for r in runs]
    total = "unpriced" if None in each else _fmt_usd(sum(c or 0.0 for c in each), False, ".4f")
    return (
        f"| `{case.case.id}` | {len(runs)} | {_range(s['f1'], '.3f')} | "
        f"{_range(s['critical_accuracy'], '.3f')} | {s['all_critical_right']}/{len(runs)} | "
        f"{_range(s['silent_errors'], '.1f')} | {_range(s['not_flagged'], '.0%')} | {cost} | "
        f"{total} | "
        f"{s['passed']}/{len(runs)} |"
    )


def _verdict(case: CaseResult) -> str:
    """pass or FAIL against the case's gate, or "no gate" when it was not held to one."""
    if case.gate is None:
        return "no gate"
    return f"pass ({case.gate})" if case.passed else "FAIL"


def _ops_row(case: CaseResult) -> str:
    lat, cost, rev = case.ops["latency"], case.ops["cost"], case.ops["review"]
    rq = case.review_quality
    estimated = bool(cost.get("estimated"))
    per_thousand = None if cost["usd"] is None else cost["usd"] * 1000
    return (
        f"| `{case.case.id}` | {lat['total_s']:.1f}s | {lat['per_page_s'] or 0:.1f}s | "
        f"{_fmt_usd(cost['usd'], estimated, '.4f')} | "
        f"{_fmt_usd(per_thousand, estimated, ',.2f')} | "
        f"{(not_flagged_rate(rev) or 0):.0%} | "
        f"{'yes' if rev.get('needs_person') else 'no'} | "
        f"{rq['errors_flagged']} / {rq['errors']} | {rq['silent_errors']} | "
        f"{'n/a' if rq['flag_precision'] is None else format(rq['flag_precision'], '.0%')} |"
    )


def _fmt_usd(usd: float | None, estimated: bool, spec: str) -> str:
    """``unpriced``, ``$0``, ``$0.0145`` or, for estimated token counts, ``≈$0.0145``."""
    if usd is None:
        return "unpriced"
    if usd == 0:
        return "$0"
    return f"{'≈' if estimated else ''}${usd:{spec}}"


def _case_section(case: CaseResult, *, show_correct: bool) -> list[str]:
    lines = ["", f"### `{case.case.id}` — {case.case.description}", ""]
    if len(case.repeat_results) > 1:
        lines.append(
            f"Shown: repeat {case.shown_repeat} of {len(case.repeat_results)}, the worst by F1."
        )
        lines.append("")
    lines += [f"- gate failed: {failure}" for failure in case.failures]
    lines += [f"- regression: {reg}" for reg in case.regressions]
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
    return lines


def write_reports(result: SuiteResult, out_dir: Path) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / "eval_results.json"
    md_path = out_dir / "eval_report.md"
    # Whole or not at all, and LF on every OS (the reference runs are committed).
    results = result.results().model_dump(mode="json")
    write_text_atomic(json_path, json.dumps(results, indent=2))
    write_text_atomic(md_path, to_markdown(result))
    return json_path, md_path
