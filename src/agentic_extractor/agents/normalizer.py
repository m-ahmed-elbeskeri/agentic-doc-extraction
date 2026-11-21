"""Normalisation agent: canonical formats + conservative OCR repair, with an audit trail."""

from __future__ import annotations

from agentic_extractor.agents.base import Agent
from agentic_extractor.normalize import normalize
from agentic_extractor.state import DocumentState
from agentic_extractor.types import Severity

REPAIR_CONFIDENCE_FACTOR = 0.85
INVALID_CONFIDENCE_FACTOR = 0.5


class NormalizationAgent(Agent):
    name = "normalizer"

    def run(self, state: DocumentState) -> None:
        cfg = state.settings.normalization
        repaired = invalid = 0
        for cand in state.candidates.values():
            if cand.value is None:
                continue
            result = normalize(cand.kind, cand.value, cfg)
            if result.value != cand.value:
                if cand.raw is None:
                    cand.raw = str(cand.value)
                cand.value = result.value
            new_repairs = [r for r in result.repairs if r not in cand.notes]
            if new_repairs:
                cand.notes.extend(new_repairs)
                cand.repairs += len(new_repairs)
                cand.confidence *= REPAIR_CONFIDENCE_FACTOR
                repaired += 1
            if not result.ok:
                invalid += 1
                cand.confidence *= INVALID_CONFIDENCE_FACTOR
                self.issue(
                    state,
                    Severity.ERROR,
                    "INVALID_FORMAT",
                    f"{cand.kind} value {cand.value!r} is not valid after normalisation",
                    cand.path,
                    reviewable=True,
                )
        state.send(
            self.name,
            "validation",
            "normalized",
            f"normalised {len(state.candidates)} candidates; {repaired} OCR repairs, "
            f"{invalid} still invalid",
            {"repaired": repaired, "invalid": invalid},
        )
