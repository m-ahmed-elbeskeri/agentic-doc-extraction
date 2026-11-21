"""Reconciliation agent: cross-field consensus repair of names.

The same people appear several times on a form (trustee name, bank account holder,
signature block, email address, username). When one occurrence of a name token is unique
in the document and is a single edit away from a token that several *other* fields agree
on, it is almost certainly an OCR slip ("Tane" vs "Jane") and is repaired - with the
supporting fields recorded as evidence.
"""

from __future__ import annotations

import re
from collections import defaultdict

from agentic_extractor.agents.base import Agent
from agentic_extractor.state import DocumentState
from agentic_extractor.types import FieldCandidate

_TOKEN = re.compile(r"[a-z]{3,}")


def edit_distance(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _tokens(cand: FieldCandidate) -> set[str]:
    value = str(cand.value).lower()
    if cand.kind == "email":
        value = value.split("@", 1)[0]
    return set(_TOKEN.findall(value))


class ReconciliationAgent(Agent):
    name = "reconciler"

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
            if cand.kind not in self.NAME_KINDS:
                continue
            for tok in _tokens(cand):
                if len(support[tok]) > 1:
                    continue
                best = self._best_alternative(tok, support, cand.path)
                if best is None:
                    continue
                evidence = sorted(support[best] - {cand.path})
                cand.value = self._replace_token(cand, tok, best)
                cand.repairs += 1
                cand.notes.append(
                    f"reconciled {tok!r} -> {best!r} (agreed by {', '.join(evidence)})"
                )
                cand.confidence = max(cand.confidence, 0.85)
                fixes += 1
                fixed.append(f"{cand.path} ({tok} -> {best})")
        state.send(
            self.name,
            "validation",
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
            if other != tok
            and len(paths - {path}) >= 2
            and abs(len(other) - len(tok)) <= 1
            and edit_distance(tok, other) == 1
        ]
        return max(options)[1] if options else None

    @staticmethod
    def _replace_token(cand: FieldCandidate, old: str, new: str) -> str:
        value = str(cand.value)
        if cand.kind == "email":
            local, _, domain = value.partition("@")
            local = re.sub(rf"(?i)\b{re.escape(old)}\b", new, local)
            return f"{local}@{domain}" if domain else local
        return re.sub(rf"(?i)\b{re.escape(old)}\b", new.title(), value)
