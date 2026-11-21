"""Assembling the output document from the candidates on the blackboard.

Used by the synthesiser for the final output and by the validator to check the document the
current candidates would make. Pure: it reads candidates and a schema, and returns a document.
"""

from __future__ import annotations

from typing import Any

from agentic_extractor.core.paths import parse_path, set_path
from agentic_extractor.core.records import FieldCandidate
from agentic_extractor.core.schema import resolve_refs


def _node_for(path: str, resolved: dict[str, Any]) -> dict[str, Any] | None:
    """The schema node at ``path``, in a schema whose ``$ref``s are already resolved."""
    node: dict[str, Any] | None = resolved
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


def _blank(value: Any) -> bool:
    return value in (None, {}, [])


def _prune(value: Any) -> Any:
    """Drop empty containers, and blank records at the end of a list (a blank second trustee).

    A blank record *before* a filled one stays, as ``{}``: removing it would renumber the
    records after it, so ``trustee_details[1]`` in the report (its checks, boxes and review)
    would name ``[0]`` in the output, and trustee *i* would no longer match the signature *i*.
    """
    if isinstance(value, dict):
        pruned = {k: _prune(v) for k, v in value.items()}
        pruned = {k: v for k, v in pruned.items() if v not in ({}, [])}
        # An object whose leaves are all null carries no information.
        if pruned and all(v is None for v in pruned.values()):
            return {}
        return pruned
    if isinstance(value, list):
        items = [_prune(v) for v in value]
        while items and _blank(items[-1]):
            items.pop()
        return [{} if v is None else v for v in items]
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


def build_document(candidates: dict[str, FieldCandidate], schema: dict[str, Any]) -> dict[str, Any]:
    """The output document from the candidates: shaped and ordered like ``schema``, with blank
    records dropped and values outside the schema left out."""
    resolved: dict[str, Any] = resolve_refs(schema, schema)  # once, not per candidate
    doc: dict[str, Any] = {}
    for path in sorted(candidates, key=_sort_key):
        cand = candidates[path]
        node = _node_for(path, resolved)
        if node is None:
            continue  # not part of the output contract
        if cand.value is None and not _nullable(node):
            continue
        set_path(doc, path, cand.value)
    pruned = _prune(doc)
    result: dict[str, Any] = _order_like_schema(pruned, resolved)
    return result


def _sort_key(path: str) -> list[Any]:
    return [(0, p) if isinstance(p, int) else (1, p) for p in parse_path(path)]
