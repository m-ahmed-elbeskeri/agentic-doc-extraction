"""Output-schema helpers: validation and VLM-friendly projections. Each form's schema is its
contract's (``FormContract.schema``)."""

from __future__ import annotations

import copy
import json
from collections.abc import Sequence
from functools import lru_cache
from typing import TYPE_CHECKING, Any

from jsonschema import Draft7Validator, FormatChecker
from pydantic import ValidationError

from agentic_extractor.core.paths import PathPart, format_path, parse_path
from agentic_extractor.core.records import Issue, IssueCode, Severity

if TYPE_CHECKING:
    from agentic_extractor.forms import FormContract


def validate_document(doc: Any, schema: dict[str, Any]) -> list[Issue]:
    """JSON-Schema validation (with ``date`` / ``email`` format checks) as Issues."""
    validator = Draft7Validator(schema, format_checker=FormatChecker())
    issues = []
    for err in sorted(validator.iter_errors(doc), key=lambda e: list(e.absolute_path)):
        path = format_path(list(err.absolute_path))
        issues.append(
            Issue(
                severity=Severity.ERROR,
                code=IssueCode.SCHEMA_VIOLATION,
                message=err.message,
                path=path or None,
                agent="schema",
            )
        )
    return issues


def validation_report(document: Any, form: FormContract) -> dict[str, Any]:
    """Both validators' verdicts on a document of ``form``: its JSON Schema and typed model.

    ``{"valid": bool, "errors": [{"path", "message", "source"}]}``, where ``path`` is an output
    path (``trustee_details[0].surname``, ``$`` for the document) and ``source`` is
    ``json-schema`` or ``pydantic``.
    """
    errors = [
        {"path": i.path or "$", "message": i.message, "source": "json-schema"}
        for i in validate_document(document, form.schema)
    ]
    try:
        form.model.model_validate(document)
    except ValidationError as exc:
        errors += [
            {
                "path": pydantic_error_path(e["loc"]) or "$",
                "message": e["msg"],
                "source": "pydantic",
            }
            for e in exc.errors()
        ]
    return {"valid": not errors, "errors": errors}


def pydantic_error_path(loc: Sequence[PathPart]) -> str | None:
    """A Pydantic error location as an output path, ``a[0].b`` like every other path here.

    Validator-function entries (``function-after[...]``) are not part of the document.
    """
    parts = [p if isinstance(p, int) else str(p) for p in loc if not str(p).startswith("function-")]
    return format_path(parts) or None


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


def section_schema(key: str, schema: dict[str, Any]) -> dict[str, Any]:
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
    # Blank text is "" rather than null. The Anthropic API allows at most 16 nullable or union
    # fields in one schema (and at most 24 optional ones), and a section such as a trustee's
    # has more, so only fields that cannot be text (true/false, numbers) stay nullable. It also
    # refuses an enum beside a type list. Both were found in the first live vlm runs
    # (docs/EVALUATION.md, experiment 26); the extractor reads "" as blank (blank_to_none).
    types = [t for t in _as_list(typ or "string") if t != "null"]
    if "enum" in out:
        values = [v for v in out["enum"] if v is not None]
        out["enum"] = values if "" in values else [*values, ""]
        out["type"] = "string"
        out["description"] = _with(out.get("description", ""), BLANK_HINT)
        return out
    if types == ["string"]:
        out["type"] = "string"
        out["description"] = _with(out.get("description", ""), BLANK_HINT)
        return out
    if typ is not None:
        out["type"] = list(dict.fromkeys([*types, "null"]))
    return out


BLANK_HINT = 'An empty string "" when the box is blank.'


def _with(desc: str, extra: str) -> str:
    return f"{desc} {extra}" if desc else extra


def blank_to_none(value: Any) -> Any:
    """A model's answer with every blank text ("") as None, as the rest of the pipeline reads
    blanks (``to_llm_schema`` asks for "" where a schema cannot hold more nullable fields)."""
    if isinstance(value, dict):
        return {k: blank_to_none(v) for k, v in value.items()}
    if isinstance(value, list):
        return [blank_to_none(v) for v in value]
    return None if isinstance(value, str) and not value.strip() else value


def _as_list(typ: Any) -> list[str]:
    return list(typ) if isinstance(typ, list) else [typ]


def _non_null(typ: Any) -> Any:
    types = [t for t in _as_list(typ) if t != "null"]
    return types[0] if len(types) == 1 else types


def leaf_type(path_schema: dict[str, Any]) -> str:
    typ = path_schema.get("type", "string")
    types = [t for t in _as_list(typ) if t != "null"]
    return types[0] if types else "string"


def resolved(schema: dict[str, Any]) -> dict[str, Any]:
    """``schema`` with its ``$ref``s inlined, worked out once per schema (shared: read it,
    do not change it)."""
    return _resolved(json.dumps(schema))  # key order kept: it orders the output


@lru_cache(maxsize=16)
def _resolved(text: str) -> dict[str, Any]:
    schema = json.loads(text)
    out: dict[str, Any] = resolve_refs(schema, schema)
    return out


def node_at(path: str, schema: dict[str, Any]) -> dict[str, Any] | None:
    """The node of a resolved ``schema`` at ``path`` (``a.b[0].c``), or None: the one walk
    of a schema by an output path."""
    node: Any = schema
    for part in parse_path(path):
        if not isinstance(node, dict):
            return None
        node = (
            node.get("items") if isinstance(part, int) else (node.get("properties") or {}).get(part)
        )
    return node if isinstance(node, dict) else None


def type_at(path: str, schema: dict[str, Any]) -> str | None:
    """The JSON type of ``schema``'s leaf at ``path`` (``a.b[0].c``), or None."""
    node = node_at(path, resolved(schema))
    return leaf_type(node) if node is not None else None
