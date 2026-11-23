"""A run's case files (``outputs/<case>[.r<k>].output.json`` and ``.report.json``): written once
per way the document was read, and cleared when an output folder is used again."""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from agentic_extractor.files import write_json_atomic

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
