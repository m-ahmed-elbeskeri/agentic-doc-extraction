"""Synthesis agent: assembles the final schema-shaped JSON from accepted candidates."""

from __future__ import annotations

from typing import Any

from agentic_extractor.agents.base import Agent
from agentic_extractor.paths import parse_path, set_path
from agentic_extractor.schema import load_schema, resolve_refs, validate_document
from agentic_extractor.state import DocumentState
from agentic_extractor.types import FieldCandidate, Severity


def _node_for(path: str, schema: dict[str, Any]) -> dict[str, Any] | None:
    node: dict[str, Any] | None = resolve_refs(schema, schema)
    for part in parse_path(path):
        if node is None:
            return None
        node = node.get("items") if isinstance(part, int) else node.get("properties", {}).get(part)
    return node


def _nullable(node: dict[str, Any] | None) -> bool:
    if not node:
        return False
    typ = node.get("type")
    return isinstance(typ, list) and "null" in typ


def _prune(value: Any) -> Any:
    """Drop empty containers; arrays are compacted (blank trustee 2 disappears)."""
    if isinstance(value, dict):
        pruned = {k: _prune(v) for k, v in value.items()}
        pruned = {k: v for k, v in pruned.items() if v not in ({}, [])}
        # An object whose leaves are all null carries no information.
        if pruned and all(v is None for v in pruned.values()):
            return {}
        return pruned
    if isinstance(value, list):
        items = [_prune(v) for v in value]
        return [v for v in items if v not in (None, {}, [])]
    return value


def _order_like_schema(value: Any, node: dict[str, Any] | None) -> Any:
    if isinstance(value, dict) and node:
        props = node.get("properties", {})
        ordered = {k: _order_like_schema(value[k], props.get(k)) for k in props if k in value}
        ordered.update({k: v for k, v in value.items() if k not in ordered})
        return ordered
    if isinstance(value, list) and node:
        return [_order_like_schema(v, node.get("items")) for v in value]
    return value


def build_document(candidates: dict[str, FieldCandidate]) -> dict[str, Any]:
    schema = load_schema()
    doc: dict[str, Any] = {}
    for path in sorted(candidates, key=_sort_key):
        cand = candidates[path]
        node = _node_for(path, schema)
        if node is None:
            continue  # not part of the output contract
        if cand.value is None and not _nullable(node):
            continue
        set_path(doc, path, cand.value)
    pruned = _prune(doc)
    result: dict[str, Any] = _order_like_schema(pruned, resolve_refs(schema, schema))
    return result


def _sort_key(path: str) -> list[Any]:
    return [(0, p) if isinstance(p, int) else (1, p) for p in parse_path(path)]


class SynthesisAgent(Agent):
    """Builds the output and guarantees it conforms to the JSON-Schema contract.

    A value that still violates the contract after normalisation (and review, in hybrid
    mode) is *quarantined*: left out of the output, reported as an issue with its raw
    reading, and kept in the run report - never emitted as invalid data.
    """

    name = "synthesizer"
    MAX_PASSES = 5

    def run(self, state: DocumentState) -> None:
        candidates = dict(state.candidates)
        quarantined: list[str] = []
        doc = build_document(candidates)
        for _ in range(self.MAX_PASSES):
            bad = {i.path for i in validate_document(doc) if i.path in candidates}
            if not bad:
                break
            for path in sorted(bad):
                cand = candidates.pop(path)
                quarantined.append(path)
                self.issue(
                    state,
                    Severity.WARNING,
                    "QUARANTINED",
                    f"left out of the output: {cand.value!r} does not conform to the "
                    "schema (kept in the run report for a human)",
                    path,
                )
            doc = build_document(candidates)
        state.output = doc
        leaves = sum(1 for c in candidates.values() if c.value is not None)
        state.send(
            self.name,
            "orchestrator",
            "document_ready",
            f"assembled {len(doc)} sections from {leaves} values"
            + (f"; quarantined {len(quarantined)} invalid value(s)" if quarantined else ""),
            {"sections": list(doc), "quarantined": quarantined},
        )
