"""Normalisation agent: canonical formats + conservative OCR repair, with an audit trail."""

from __future__ import annotations

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.confidence import INVALID_CONFIDENCE_FACTOR, REPAIR_CONFIDENCE_FACTOR
from agentic_extractor.core.field_paths import matches_any
from agentic_extractor.core.records import (
    CandidateFlag,
    FieldCandidate,
    IssueCode,
    Severity,
    squash,
)
from agentic_extractor.core.state import DocumentState
from agentic_extractor.reading.glyphs import Normalized, collapse
from agentic_extractor.reading.normalize import normalize

# Kinds whose normaliser only formats (case, spacing): a change to the letters is a repair.
_FORMAT_ONLY = frozenset({"name", "text", "free_text"})
# Identity data and identifiers: a repair to one of these, or to any of the form's critical
# fields, is never silent (VALUE_REPAIRED, for a person), however sure the reading was.
FLAG_REPAIRS_OF = frozenset(
    {"name", "email", "address", "nino", "sort_code", "account_number", "postcode", "date"}
)
# The notes people read beside the flags the next run acts on (CandidateFlag): a repaired
# value is seen as repaired again, and a repaired date's doubt outlives its ISO form.
REPAIRED_IDENTITY = "identity value repaired: check it against the page"
AMBIGUOUS = "ambiguous date, could also be: "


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
        # A model's confident reading settles a guess between readings (SETTLED_BY_REVIEW).
        settled = state.review.sure(state.settings.pipeline.review_confidence_threshold)
        repaired = invalid = 0
        for cand in state.candidates.values():
            if cand.value is None:
                continue
            was_repaired, is_valid = self._normalise(state, cand, settled)
            repaired += was_repaired
            invalid += not is_valid
        self.tell(
            state,
            "normalized",
            f"normalised {len(state.candidates)} candidates; {repaired} OCR repairs, "
            f"{invalid} still invalid",
            {"repaired": repaired, "invalid": invalid},
        )

    def _normalise(
        self, state: DocumentState, cand: FieldCandidate, settled: set[str]
    ) -> tuple[bool, bool]:
        """Normalise one candidate in place and raise its doubts; whether this run repaired it
        and whether its value is valid."""
        before = cand.value
        ocr = not _from_text_layer(state, cand)
        result = normalize(
            cand.kind, before, state.settings.normalization, ocr=ocr, today=state.today
        )
        if result.value != cand.value:  # the reading as written stays in raw
            raw = str(cand.value) if cand.raw is None else None
            state.amend(cand.path, value=result.value, raw=raw)
        if formatted := [n for n in result.formatted if n not in cand.notes]:
            state.amend(cand.path, notes=formatted)  # the field's history, not a repair
        repairs = list(result.repairs)
        if not repairs and _letters_changed(cand.kind, before, result):
            # A normaliser that only formats changed the letters: never silently.
            repairs.append(f"{cand.kind}: {before!r} normalised to {result.value!r}")
        if not repairs and _case_only_changed(cand.kind, before, result):
            note = f"{cand.kind}: case {before!r} written as {result.value!r}"
            if note not in cand.notes:  # worth the field's history, not a repair
                state.amend(cand.path, notes=[note])
        new_repairs = [r for r in repairs if r not in cand.notes]
        if new_repairs:
            flagged = _repair_is_flagged(state, cand)
            marker = [REPAIRED_IDENTITY] if flagged else []
            state.amend(
                cand.path,
                notes=[*new_repairs, *(m for m in marker if m not in cand.notes)],
                repairs=len(new_repairs),
                confidence=cand.confidence * REPAIR_CONFIDENCE_FACTOR,
                flags={CandidateFlag.REPAIRED_IDENTITY} if flagged else (),
            )
        if CandidateFlag.REPAIRED_IDENTITY in cand.flags and cand.path not in settled:
            # Not sent to a model (not reviewable): a person checks a repaired identity value,
            # however sure the repair; a confident model reading settles it.
            self.issue(
                state,
                Severity.WARNING,
                IssueCode.VALUE_REPAIRED,
                f"{cand.kind} repaired from what was read: check it against the page",
                cand.path,
            )
        if result.alternatives:
            state.amend(
                cand.path,
                notes=[AMBIGUOUS + ", ".join(map(str, result.alternatives))],
                flags={CandidateFlag.AMBIGUOUS_DATE},
            )
        # Flagged, so the doubt outlives the next run (which sees an ISO date).
        if CandidateFlag.AMBIGUOUS_DATE in cand.flags and cand.path not in settled:
            self.issue(
                state,
                Severity.WARNING,
                IssueCode.DATE_AMBIGUOUS,
                # Never the other readings: a model shown them tends to pick one. They stay in
                # the field's notes, for the report and a person.
                "repaired from a reading that fits more than one date: check the day and "
                "month on the page",
                cand.path,
                reviewable=True,
            )
        if not result.ok:
            self._penalise_invalid(state, cand)
            self.issue(
                state,
                Severity.ERROR,
                IssueCode.INVALID_FORMAT,
                f"{cand.kind} value {cand.value!r} is not valid after normalisation",
                cand.path,
                reviewable=True,
            )
        return bool(new_repairs), result.ok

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


def _from_text_layer(state: DocumentState, cand: FieldCandidate) -> bool:
    """Whether ``cand`` was read from a PDF's text layer, where no OCR misread exists to repair."""
    if cand.source != "rules_extractor" or cand.page is None:
        return False
    page = next((p for p in state.pages if p.number == cand.page), None)
    return bool(page and page.has_text_layer)


def _letters_changed(kind: str, before: object, result: Normalized) -> bool:
    """Whether a normaliser that only formats changed the letters themselves."""
    return (
        kind in _FORMAT_ONLY
        and isinstance(before, str)
        and squash(str(result.value)) != squash(before)
    )


def _case_only_changed(kind: str, before: object, result: Normalized) -> bool:
    """Whether a normaliser that only formats changed nothing but the case."""
    if kind not in _FORMAT_ONLY or not isinstance(before, str):
        return False
    shown, written = str(result.value), collapse(before)
    return shown != written and shown.casefold() == written.casefold()


def _repair_is_flagged(state: DocumentState, cand: FieldCandidate) -> bool:
    """Whether a repair to ``cand`` must be checked by a person: an identifier or identity kind,
    or one of the form's critical fields."""
    return cand.kind in FLAG_REPAIRS_OF or matches_any(cand.path, state.form.critical_fields)
