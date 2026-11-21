"""Output-schema access: loading, validation and VLM-friendly projections."""

from __future__ import annotations

import copy
import json
from functools import cache
from importlib import resources
from pathlib import Path
from typing import Any

from jsonschema import Draft7Validator, FormatChecker

from agentic_extractor.types import Issue, Severity

SCHEMA_RESOURCE = "output.schema.json"


@cache
def load_schema(path: str | None = None) -> dict[str, Any]:
    if path:
        text = Path(path).read_text(encoding="utf-8")
    else:
        text = (
            resources.files("agentic_extractor.resources")
            .joinpath(SCHEMA_RESOURCE)
            .read_text(encoding="utf-8")
        )
    schema: dict[str, Any] = json.loads(text)
    Draft7Validator.check_schema(schema)
    return schema


def validate_document(doc: Any, schema: dict[str, Any] | None = None) -> list[Issue]:
    """JSON-Schema validation (with ``date`` / ``email`` format checks) as Issues."""
    schema = schema or load_schema()
    validator = Draft7Validator(schema, format_checker=FormatChecker())
    issues = []
    for err in sorted(validator.iter_errors(doc), key=lambda e: list(e.absolute_path)):
        path = _json_path(list(err.absolute_path))
        issues.append(
            Issue(
                severity=Severity.ERROR,
                code="SCHEMA_VIOLATION",
                message=err.message,
                path=path or None,
                agent="validation",
            )
        )
    return issues


def _json_path(parts: list[Any]) -> str:
    out = ""
    for part in parts:
        out += f"[{part}]" if isinstance(part, int) else (f".{part}" if out else str(part))
    return out


def resolve_refs(node: Any, root: dict[str, Any]) -> Any:
    """Inline local ``$ref``s (the schema has no recursion, so this terminates)."""
    if isinstance(node, dict):
        if "$ref" in node:
            ref: str = node["$ref"]
            if not ref.startswith("#/"):
                raise ValueError(f"only local refs are supported: {ref}")
            target: Any = root
            for part in ref[2:].split("/"):
                target = target[part]
            return {
                **resolve_refs(target, root),
                **{k: v for k, v in node.items() if k != "$ref"},
            }
        return {k: resolve_refs(v, root) for k, v in node.items() if k != "definitions"}
    if isinstance(node, list):
        return [resolve_refs(v, root) for v in node]
    return node


def section_schema(key: str, schema: dict[str, Any] | None = None) -> dict[str, Any]:
    schema = schema or load_schema()
    resolved: dict[str, Any] = resolve_refs(schema["properties"][key], schema)
    return resolved


_DROP_FOR_LLM = {"$schema", "$id", "title", "format"}


def to_llm_schema(node: dict[str, Any]) -> dict[str, Any]:
    """Project a (ref-resolved) schema into a strict structured-output schema.

    Structured outputs want every object closed (``additionalProperties: false``) and every
    property listed in ``required``. We therefore make each leaf nullable - the model
    answers ``null`` for blank boxes, and the synthesis agent prunes nulls afterwards.
    ``format`` hints are moved into the description so no validator-specific keyword is
    sent to the API.
    """
    node = copy.deepcopy(node)
    return _llm_node(node)


def _llm_node(node: dict[str, Any]) -> dict[str, Any]:
    fmt = node.get("format")
    desc = node.get("description", "")
    if fmt == "date":
        desc = (desc + " " if desc else "") + "ISO 8601 date, YYYY-MM-DD."
    elif fmt == "email":
        desc = (desc + " " if desc else "") + "Email address."
    out = {k: v for k, v in node.items() if k not in _DROP_FOR_LLM}
    if desc:
        out["description"] = desc
    typ = out.get("type")
    if typ == "object":
        props = {k: _llm_node(v) for k, v in out.get("properties", {}).items()}
        out["properties"] = props
        out["required"] = list(props)
        out["additionalProperties"] = False
        out["type"] = "object"  # objects stay non-null; their leaves carry the nulls
        return out
    if typ == "array":
        out["items"] = _llm_node(out["items"])
        out["items"]["type"] = _non_null(out["items"]["type"])
        return out
    if "enum" in out:
        out["enum"] = [*out["enum"], None] if None not in out["enum"] else out["enum"]
        out["type"] = [*_as_list(typ or "string"), "null"]
        out["type"] = list(dict.fromkeys(out["type"]))
        return out
    if typ is not None:
        out["type"] = list(dict.fromkeys([*_as_list(typ), "null"]))
    return out


def _as_list(typ: Any) -> list[str]:
    return list(typ) if isinstance(typ, list) else [typ]


def _non_null(typ: Any) -> Any:
    types = [t for t in _as_list(typ) if t != "null"]
    return types[0] if len(types) == 1 else types


def leaf_type(path_schema: dict[str, Any]) -> str:
    typ = path_schema.get("type", "string")
    types = [t for t in _as_list(typ) if t != "null"]
    return types[0] if types else "string"
