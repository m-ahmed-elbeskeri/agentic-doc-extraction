"""Normalisation agent: canonical formats + conservative OCR repair, with an audit trail."""

from __future__ import annotations

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.records import FieldCandidate, IssueCode, Severity, squash
from agentic_extractor.core.state import DocumentState
from agentic_extractor.reading.normalize import collapse, normalize

REPAIR_CONFIDENCE_FACTOR = 0.85
# Kinds whose normaliser only formats (case, spacing): a change to the letters is a repair.
_FORMAT_ONLY = frozenset({"name", "text", "free_text"})
INVALID_CONFIDENCE_FACTOR = 0.5
AMBIGUOUS = "ambiguous date, could also be: "  # the note that keeps a repaired date's doubt


class NormalizationAgent(Agent):
    """Normalises every candidate in place.

    Safe to run again, as the hybrid strategy does after each review round: a repair already
    noted is not counted twice, a value already found invalid loses confidence only once, and
    the ``IssueCode.INVALID_FORMAT`` issues always describe the current values (one per field).
    """

    name = "normalizer"
    role = "Canonical formats and OCR repair, each repair logged and doubted"
    replaces_issues = True

    def run(self, state: DocumentState) -> None:
        cfg = state.settings.normalization
        # A model's confident reading settles a guess between readings (SETTLED_BY_REVIEW).
        settled = state.review.sure(state.settings.pipeline.review_confidence_threshold)
        repaired = invalid = 0
        for cand in state.candidates.values():
            if cand.value is None:
                continue
            before = cand.value
            result = normalize(cand.kind, before, cfg)
            if result.value != cand.value:  # the reading as written stays in raw
                raw = str(cand.value) if cand.raw is None else None
                state.amend(cand.path, value=result.value, raw=raw)
            repairs = list(result.repairs)
            if (
                not repairs
                and cand.kind in _FORMAT_ONLY
                and isinstance(before, str)
                and squash(str(result.value)) != squash(before)
            ):  # a normaliser that only formats changed the letters: never silently
                repairs.append(f"{cand.kind}: {before!r} normalised to {result.value!r}")
            if (
                not repairs
                and cand.kind in _FORMAT_ONLY
                and isinstance(before, str)
                and str(result.value) != collapse(before)
                and str(result.value).casefold() == collapse(before).casefold()
            ):  # only the case changed: worth a note in the field's history, not a repair
                note = f"{cand.kind}: case {before!r} written as {result.value!r}"
                if note not in cand.notes:
                    state.amend(cand.path, notes=[note])
            new_repairs = [r for r in repairs if r not in cand.notes]
            if new_repairs:
                state.amend(
                    cand.path,
                    notes=new_repairs,
                    repairs=len(new_repairs),
                    confidence=cand.confidence * REPAIR_CONFIDENCE_FACTOR,
                )
                repaired += 1
            if result.alternatives:
                state.amend(cand.path, notes=[AMBIGUOUS + ", ".join(map(str, result.alternatives))])
            # Kept as a note, so the doubt outlives the next run (which sees an ISO date).
            doubt = next((n for n in cand.notes if n.startswith(AMBIGUOUS)), None)
            if doubt and cand.path not in settled:
                self.issue(
                    state,
                    Severity.WARNING,
                    IssueCode.DATE_AMBIGUOUS,
                    # Never the other readings: a model shown them tends to pick one. They stay
                    # in the field's notes, for the report and a person.
                    "repaired from a reading that fits more than one date: check the day and "
                    "month on the page",
                    cand.path,
                    reviewable=True,
                )
            if not result.ok:
                invalid += 1
                self._penalise_invalid(state, cand)
                self.issue(
                    state,
                    Severity.ERROR,
                    IssueCode.INVALID_FORMAT,
                    f"{cand.kind} value {cand.value!r} is not valid after normalisation",
                    cand.path,
                    reviewable=True,
                )
        self.tell(
            state,
            "normalized",
            f"normalised {len(state.candidates)} candidates; {repaired} OCR repairs, "
            f"{invalid} still invalid",
            {"repaired": repaired, "invalid": invalid},
        )

    @staticmethod
    def _penalise_invalid(state: DocumentState, cand: FieldCandidate) -> None:
        """Halve the confidence of an invalid value, once per value."""
        marker = repr(cand.value)
        if cand.penalised_invalid != marker:
            state.amend(
                cand.path,
                confidence=cand.confidence * INVALID_CONFIDENCE_FACTOR,
                penalised_invalid=marker,
            )
