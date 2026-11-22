"""The run report: what a run read, where, how sure, what it doubts and how it went.

Its shape is :class:`~agentic_extractor.core.shapes.RunReport`; ``agx extract -r`` writes it,
and the API returns it.
"""

from __future__ import annotations

from pathlib import Path

from agentic_extractor.core.records import count_by_severity
from agentic_extractor.core.shapes import RunMetrics, RunReport
from agentic_extractor.core.state import DocumentState
from agentic_extractor.environment import project_root
from agentic_extractor.folders import shown_paths
from agentic_extractor.metrics import run_metrics
from agentic_extractor.tracing import trace_url


def run_report(state: DocumentState, elapsed_s: float, metrics: RunMetrics | None) -> RunReport:
    """The report of the run that left ``state``."""
    sev = count_by_severity(state.issues)
    advisory = state.form.advisory_codes
    return {
        "source": state.source.name,
        "source_path": _project_relative(state.source),
        "template": state.template.id,
        "strategy": state.strategy,
        "summary": {
            "fields_extracted": sum(1 for c in state.candidates.values() if c.value is not None),
            "issues": sev,
            # The document as a whole: a person must look while a blocking issue remains;
            # advisory ones are for the record (FormContract.advisory_codes).
            "needs_human_review": any(i.blocks(advisory) for i in state.issues),
            "blocking_issues": sum(1 for i in state.issues if i.blocks(advisory)),
            "advisory_issues": sum(
                1 for i in state.issues if i.needs_person and not i.blocks(advisory)
            ),
            "elapsed_s": round(elapsed_s, 2),
        },
        "issues": [i.to_dict() for i in state.issues],
        "fields": [c.to_dict() for _, c in sorted(state.candidates.items()) if c.value is not None],
        # Answer areas the template located but where no value was read: shown to reviewers
        # so a missing value is as visible as a wrong one.
        "unread": [
            {"path": path, "page": page, "bbox": bbox.as_list()}
            for path, (page, bbox) in sorted(state.regions.items())
            if state.candidates.get(path) is None or state.candidates[path].value is None
        ],
        "agent_trace": [m.to_dict() for m in state.messages],
        "timings_s": {k: round(v, 3) for k, v in state.timings.items()},
        "vlm_usage": state.usage,
        "metrics": metrics or run_metrics(state, elapsed_s),
        "trace": {
            "id": state.trace_id,
            "url": trace_url(state.settings.tracing, state.trace_id),
        },
        # The folders relative to the project, as a profile gives them: no machine paths.
        "config": shown_paths(state.settings.model_dump(mode="json"), project_root()),
    }


def _project_relative(path: Path) -> str | None:
    """``path`` relative to the project (``data/heldout/x.pdf``), or None outside it: a run
    report does not carry the machine's own folder names."""
    root = project_root().resolve()
    resolved = path.resolve()
    return resolved.relative_to(root).as_posix() if resolved.is_relative_to(root) else None
