"""Reconciliation agent: cross-field consensus repair of names.

The same people appear several times on a form (trustee name, bank account holder,
signature block, email address, username). When one occurrence of a name token is unique
in the document and is a single edit away from a token that several *other* fields agree
on, it is almost certainly an OCR slip ("Tane" vs "Jane") and is repaired - with the
supporting fields recorded as evidence. Identity data is never rewritten silently: a repair
never raises the reading's confidence, and it is flagged (NAME_RECONCILED) for a model or a
person to confirm against the page. A field a model has reviewed is never repaired.
"""

from __future__ import annotations

import re
from collections import defaultdict

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.confidence import RECONCILED_CONFIDENCE
from agentic_extractor.core.records import FieldCandidate, IssueCode, Severity
from agentic_extractor.core.state import DocumentState
from agentic_extractor.reading.normalize import smart_title

TOKEN = re.compile(r"[a-z]{3,}")  # a word long enough to compare
# Letters a hand or OCR confuses, for the short tokens where any one-letter difference could
# just as well be another name (Dane, Jane): s/o in "Dse", t/j in "Tane".
LOOK_ALIKE: frozenset[frozenset[str]] = frozenset(
    frozenset(pair)
    for pair in ("so", "tj", "ao", "au", "ec", "il", "ij", "nh", "nm", "uv", "rn", "lt", "ce")
)


def plausible_misread(token: str, other: str) -> bool:
    """Whether ``token`` could be ``other`` misread: one letter read as another, never one
    added or dropped (Ann, Anna and Jon, John are different names); for a word of four letters
    or fewer, only a look-alike pair."""
    if len(token) != len(other):
        return False
    differ = [frozenset((a, b)) for a, b in zip(token, other, strict=True) if a != b]
    return len(differ) == 1 and (len(token) > 4 or differ[0] in LOOK_ALIKE)


def _tokens(cand: FieldCandidate) -> set[str]:
    value = str(cand.value).lower()
    if cand.kind == "email":
        value = value.split("@", 1)[0]
    return set(TOKEN.findall(value))


class ReconciliationAgent(Agent):
    name = "reconciler"
    role = "Repairs a name to agree with the same name elsewhere, and flags it"

    NAME_KINDS = frozenset({"name", "email"})

    def run(self, state: DocumentState) -> None:
        cands = [
            c
            for c in state.candidates.values()
            if isinstance(c.value, str) and c.kind in self.NAME_KINDS | {"username"}
        ]
        support: dict[str, set[str]] = defaultdict(set)
        for cand in cands:
            if cand.kind == "username":
                continue
            for tok in _tokens(cand):
                support[tok].add(cand.path)
        usernames = [str(c.value).lower() for c in cands if c.kind == "username"]
        for tok in list(support):
            for i, uname in enumerate(usernames):
                if tok in uname:
                    support[tok].add(f"username#{i}")

        fixes = 0
        fixed: list[str] = []
        for cand in cands:
            # A value a model has read stands: it still supports other fields, but is not
            # "repaired" back towards what OCR misread elsewhere.
            if cand.kind not in self.NAME_KINDS or state.review.answered(cand.path):
                continue
            for tok in _tokens(cand):
                if len(support[tok]) > 1:
                    continue
                best = self._best_alternative(tok, support, cand.path)
                if best is None:
                    continue
                written = self._written(best, state, support[best] - {cand.path})
                repaired = self._replace_token(cand, tok, best, written)
                if repaired == cand.value:  # the token sits where it cannot be replaced
                    continue  # (a word boundary does not fall between letters and digits)
                evidence = sorted(support[best] - {cand.path})
                state.revise(
                    cand.path,
                    repaired,
                    by=self.name,
                    note=f"reconciled {tok!r} -> {best!r} (agreed by {', '.join(evidence)})",
                    # Two or more other fields agreeing is strong evidence, but still a repair.
                    confidence=min(cand.confidence, RECONCILED_CONFIDENCE),
                )
                self.issue(
                    state,
                    Severity.WARNING,
                    IssueCode.NAME_RECONCILED,
                    f"read {tok!r}, repaired to {best!r} to agree with {len(evidence)} other "
                    "field(s); check it against the page",
                    cand.path,
                    reviewable=True,
                )
                fixes += 1
                fixed.append(f"{cand.path} ({tok} -> {best})")
        self.tell(
            state,
            "reconciled",
            f"cross-field name consensus: {fixes} token repair(s)"
            + (f": {'; '.join(fixed)}" if fixed else ""),
            {"fixes": fixes, "fields": fixed},
        )

    @staticmethod
    def _best_alternative(tok: str, support: dict[str, set[str]], path: str) -> str | None:
        options = [
            (len(paths - {path}), other)
            for other, paths in support.items()
            if other != tok and len(paths - {path}) >= 2 and plausible_misread(tok, other)
        ]
        return max(options)[1] if options else None

    @staticmethod
    def _replace_token(cand: FieldCandidate, old: str, new: str, written: str) -> str:
        value = str(cand.value)
        if cand.kind == "email":
            local, _, domain = value.partition("@")
            local = re.sub(rf"(?i)\b{re.escape(old)}\b", new, local)
            return f"{local}@{domain}" if domain else local
        return re.sub(rf"(?i)\b{re.escape(old)}\b", written, value)

    @staticmethod
    def _written(new: str, state: DocumentState, paths: set[str]) -> str:
        """``new`` cased as a supporting name field has it, normalised already (``McDonald``);
        failing one, as the name normaliser cases a word."""
        for path in sorted(paths):
            cand = state.candidates.get(path)
            if cand is None or cand.kind != "name" or not isinstance(cand.value, str):
                continue
            if found := re.search(rf"(?i)\b{re.escape(new)}\b", cand.value):
                return found.group(0)
        return smart_title(new, name=True)
