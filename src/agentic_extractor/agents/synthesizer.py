"""Synthesis agent: assembles the final schema-shaped JSON from accepted candidates."""

from __future__ import annotations

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.document import build_document
from agentic_extractor.core.records import IssueCode, Severity
from agentic_extractor.core.schema import validation_report
from agentic_extractor.core.state import DocumentState


class SynthesisAgent(Agent):
    """Builds the output and guarantees it passes both layers of the output contract: the
    JSON Schema and the form's typed model (``validation_report``, what ``agx validate`` and
    the API's validate check).

    A value either layer still refuses after normalisation (and review, in hybrid mode) is
    *quarantined*: left out of the output, reported as an issue with its raw reading, and kept
    in the run report - never emitted as invalid data.
    """

    name = "synthesizer"
    role = "Assembles the schema-valid document; leaves out what still breaks it"
    MAX_PASSES = 5

    def run(self, state: DocumentState) -> None:
        schema = state.form.schema
        candidates = dict(state.candidates)
        quarantined: list[str] = []
        doc = build_document(candidates, schema)
        for _ in range(self.MAX_PASSES):
            refused = validation_report(doc, state.form)["errors"]
            bad = {e["path"] for e in refused if e["path"] in candidates}
            if not bad:
                break
            for path in sorted(bad):
                cand = candidates.pop(path)
                quarantined.append(path)
                self.issue(
                    state,
                    Severity.WARNING,
                    IssueCode.QUARANTINED,
                    f"left out of the output: {cand.value!r} does not conform to the "
                    "schema or the form's model (kept in the run report for a human)",
                    path,
                )
            doc = build_document(candidates, schema)
        # Quarantine removes leaf values. A violation it cannot fix (a schema's `required` or
        # `minItems`, a whole record) is never emitted silently: the run reports it.
        for left in validation_report(doc, state.form)["errors"]:
            self.issue(
                state,
                Severity.ERROR,
                IssueCode.SCHEMA_VIOLATION,
                f"the output breaks the {left['source']} contract and no single value can be "
                f"left out to fix it: {left['message']}",
                None if left["path"] == "$" else left["path"],
            )
        state.output = doc
        leaves = sum(1 for c in candidates.values() if c.value is not None)
        self.tell(
            state,
            "document_ready",
            f"assembled {len(doc)} sections from {leaves} values"
            + (f"; quarantined {len(quarantined)} invalid value(s)" if quarantined else ""),
            {"sections": list(doc), "quarantined": quarantined},
            to="orchestrator",
        )
