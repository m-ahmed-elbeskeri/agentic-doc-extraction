"""Synthesis agent: assembles the final schema-shaped JSON from accepted candidates."""

from __future__ import annotations

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.document import build_document
from agentic_extractor.core.records import IssueCode, Severity
from agentic_extractor.core.schema import validate_document
from agentic_extractor.core.state import DocumentState


class SynthesisAgent(Agent):
    """Builds the output and guarantees it conforms to the JSON-Schema contract.

    A value that still violates the contract after normalisation (and review, in hybrid
    mode) is *quarantined*: left out of the output, reported as an issue with its raw
    reading, and kept in the run report - never emitted as invalid data.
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
            bad = {i.path for i in validate_document(doc, schema) if i.path in candidates}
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
                    "schema (kept in the run report for a human)",
                    path,
                )
            doc = build_document(candidates, schema)
        # Quarantine removes leaf values. A violation it cannot fix (a schema's `required` or
        # `minItems`, a whole record) is never emitted silently: the run reports it.
        for left in validate_document(doc, schema):
            self.issue(
                state,
                Severity.ERROR,
                IssueCode.SCHEMA_VIOLATION,
                f"the output breaks the schema and no single value can be left out to fix it: "
                f"{left.message}",
                left.path,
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
