"""Check that the committed deliverables in output/ are what the code produces now.

    uv run agx extract data/DataExtraction.pdf -o fresh.json -r fresh.report.json
    uv run python scripts/check_output.py fresh.json fresh.report.json
    uv run python scripts/check_output.py cascade.json cascade.report.json DataExtraction.cascade

The third argument names the committed pair (``output/<name>.json`` and
``output/<name>.report.json``): ``DataExtraction`` by default, the offline deliverable.

    uv run python scripts/check_output.py --recorded DataExtraction.live

checks a recorded pair instead (a live API run's, which no command here produces again
without a key and money): its document passes both contract layers and its report is the
report of that document (the same values, field by field).

Compares the document exactly, and the run report's essentials (each field's value and source,
each issue's code and path, the issue counts), leaving out what varies by machine. Exits 1
with the first difference, so CI fails when a change to the code is not followed by
`make extract`. Exits 1 too unless the document passes both layers of its form's contract
(the JSON Schema and the typed model, as `agx validate` checks it).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

OUTPUT = Path(__file__).resolve().parents[1] / "output"


def essentials(report: dict[str, Any]) -> dict[str, Any]:
    """What a run report says, without what varies by machine (confidences and the messages
    that quote them, timings, the trace, folders): each field's value and the agent that set it,
    each issue's code and path, and the issue counts."""
    return {
        "summary": {k: v for k, v in report["summary"].items() if k != "elapsed_s"},
        "fields": {f["path"]: [f.get("value"), f.get("source")] for f in report["fields"]},
        "issues": sorted(f"{i['code']} {i.get('path')}" for i in report["issues"]),
        "template": report["template"],
        "strategy": report["strategy"],
    }


def first_difference(want: Any, got: Any, path: str = "$") -> str | None:
    if isinstance(want, dict) and isinstance(got, dict):
        for key in sorted(set(want) | set(got)):
            if key not in want or key not in got:
                where = "fresh run" if key in got else "committed file"
                return f"{path}.{key}: only in the {where}"
            if (found := first_difference(want[key], got[key], f"{path}.{key}")) is not None:
                return found
        return None
    if isinstance(want, list) and isinstance(got, list) and len(want) == len(got):
        for i, (a, b) in enumerate(zip(want, got, strict=True)):
            if (found := first_difference(a, b, f"{path}[{i}]")) is not None:
                return found
        return None
    return None if want == got else f"{path}: {json.dumps(want)[:80]} -> {json.dumps(got)[:80]}"


def main(document: str, report: str, name: str = "DataExtraction") -> int:
    pairs = (
        (f"{name}.json", Path(document)),
        (f"{name}.report.json", Path(report)),
    )
    for file, fresh in pairs:
        committed = json.loads((OUTPUT / file).read_text(encoding="utf-8"))
        produced = json.loads(fresh.read_text(encoding="utf-8"))
        if file.endswith(".report.json"):
            committed, produced = essentials(committed), essentials(produced)
        if (diff := first_difference(committed, produced)) is not None:
            print(f"output/{file} is stale (run `make extract`): {diff}", file=sys.stderr)
            return 1
    from agentic_extractor.core.schema import validation_report
    from agentic_extractor.forms import form_contract, load_template

    template = json.loads(Path(report).read_text(encoding="utf-8"))["template"]
    form = form_contract(load_template(template).id)
    document_json = json.loads((OUTPUT / f"{name}.json").read_text(encoding="utf-8"))
    if errors := validation_report(document_json, form)["errors"]:
        first = errors[0]
        print(
            f"output/{name}.json fails its contract ({first['source']}): {first['path']}: "
            f"{first['message']} ({len(errors)} error(s))",
            file=sys.stderr,
        )
        return 1
    print(f"output/{name}.* matches the code and passes both contract layers", file=sys.stderr)
    return 0


def check_recorded(name: str) -> int:
    """A recorded pair: kept as it was recorded, so not compared with a fresh run; its document
    must pass both contract layers and match its report's fields."""
    from agentic_extractor.core.field_paths import flatten
    from agentic_extractor.core.schema import validation_report
    from agentic_extractor.forms import form_contract, load_template

    document = json.loads((OUTPUT / f"{name}.json").read_text(encoding="utf-8"))
    report = json.loads((OUTPUT / f"{name}.report.json").read_text(encoding="utf-8"))
    form = form_contract(load_template(report["template"]).id)
    if errors := validation_report(document, form)["errors"]:
        first = errors[0]
        print(
            f"output/{name}.json fails its contract ({first['source']}): {first['path']}: "
            f"{first['message']} ({len(errors)} error(s))",
            file=sys.stderr,
        )
        return 1
    written = {p: v for p, v in flatten(document) if v is not None}
    reported = {f["path"]: f.get("value") for f in report["fields"]}
    if (diff := first_difference(reported, {p: written.get(p) for p in reported})) is not None:
        print(f"output/{name}.json is not its report's document: {diff}", file=sys.stderr)
        return 1
    print(
        f"output/{name}.* (recorded: {report['strategy']}, {report['config']['vlm']['model']}) "
        "passes both contract layers and matches its report",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    if sys.argv[1:2] == ["--recorded"]:
        sys.exit(check_recorded(sys.argv[2]))
    sys.exit(main(*sys.argv[1:4]))
