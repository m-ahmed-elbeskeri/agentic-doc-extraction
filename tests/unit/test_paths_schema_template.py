from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from agentic_extractor.core.field_paths import flatten, get_path, parse_path, set_path
from agentic_extractor.core.schema import (
    section_schema,
    to_llm_schema,
    validate_document,
)
from agentic_extractor.core.template import FormTemplate
from agentic_extractor.forms import form_contract, load_template

ROOT = Path(__file__).resolve().parents[2]


def load_schema() -> dict[str, Any]:
    return form_contract("aj_bell_bare_trust").schema


# ------------------------------------------------------------------ paths
def test_path_roundtrip() -> None:
    doc: dict[str, Any] = {}
    set_path(doc, "a.b[1].c", 5)
    assert doc == {"a": {"b": [None, {"c": 5}]}}
    assert get_path(doc, "a.b[1].c") == 5
    assert get_path(doc, "a.x.y", "dflt") == "dflt"
    assert parse_path("t[0].s") == ["t", 0, "s"]
    assert dict(flatten(doc)) == {"a.b[0]": None, "a.b[1].c": 5}


# ------------------------------------------------------------------ schema
def test_golden_files_conform_to_schema(
    full_golden: dict[str, Any], small_golden: dict[str, Any]
) -> None:
    assert validate_document(full_golden, load_schema()) == []
    assert validate_document(small_golden, load_schema()) == []


def test_schema_rejects_bad_documents() -> None:
    issues = validate_document(
        {"donor_details": {"title": "Sir", "date_of_birth": "1/1/1980", "extra": 1}}, load_schema()
    )
    messages = " ".join(i.message for i in issues)
    assert "'Sir' is not one of" in messages
    assert "is not a 'date'" in messages
    assert "Additional properties" in messages


def test_section_schema_resolves_refs() -> None:
    donor = section_schema("donor_details", load_schema())
    assert donor["properties"]["title"]["enum"][0] == "Dr"
    assert "$ref" not in str(donor)


def test_llm_schema_is_strict_and_nullable() -> None:
    llm = to_llm_schema(section_schema("trustee_details", load_schema()))
    item = llm["items"]
    assert item["type"] == "object"
    assert item["additionalProperties"] is False
    assert set(item["required"]) == set(item["properties"])
    # Blank text is "" (not null), so a section stays within the API's limit on nullable fields.
    assert item["properties"]["surname"]["type"] == "string"
    title = item["properties"]["title"]
    assert title["type"] == "string" and "Dr" in title["enum"] and "" in title["enum"]
    assert None not in title["enum"]
    assert "format" not in str(llm)  # moved into descriptions
    nested = item["properties"]["not_born_in_uk"]
    assert nested["type"] == "object" and nested["additionalProperties"] is False


def test_every_section_schema_stays_within_the_api_limits() -> None:
    """The shapes the Anthropic API refused in the first live vlm runs, for every section: an
    enum beside a type list; more than 16 nullable or union fields; any optional field."""
    schema = load_schema()

    def unions(node: object) -> int:
        if isinstance(node, list):
            return sum(unions(v) for v in node)
        if not isinstance(node, dict):
            return 0
        if "enum" in node:
            assert not isinstance(node.get("type"), list), node
            assert None not in node["enum"], node
        if node.get("type") == "object":
            assert set(node["required"]) == set(node["properties"]), node  # nothing optional
        own = isinstance(node.get("type"), list) or "anyOf" in node
        return int(own) + sum(unions(v) for v in node.values())

    for key in schema["properties"]:
        assert unions(to_llm_schema(section_schema(key, schema))) <= 16, key


def test_a_page_reading_request_stays_within_the_api_limits_with_its_confidence() -> None:
    """The whole request schema the VLM extractor sends: the section plus one confidence."""
    from agentic_extractor.agents.vlm_extractor import CONFIDENCE_KEY, CONFIDENCE_SCHEMA

    schema = load_schema()
    for key in schema["properties"]:
        request = {
            "type": "object",
            "properties": {
                key: to_llm_schema(section_schema(key, schema)),
                CONFIDENCE_KEY: CONFIDENCE_SCHEMA,
            },
            "required": [key, CONFIDENCE_KEY],
        }
        assert set(request["required"]) == set(request["properties"])  # nothing optional
        assert CONFIDENCE_SCHEMA["type"] == "number"  # not nullable: no union added


def test_blank_text_from_a_model_is_read_as_blank() -> None:
    from agentic_extractor.core.schema import blank_to_none

    answer = {"surname": "", "title": "Dr", "tick": None, "kids": [{"name": " "}], "n": 0}
    assert blank_to_none(answer) == {
        "surname": None,
        "title": "Dr",
        "tick": None,
        "kids": [{"name": None}],
        "n": 0,
    }


def test_schema_is_draft7_valid() -> None:
    assert load_schema()["$schema"].startswith("http://json-schema.org/draft-07")


# ------------------------------------------------------------------ template
def test_packaged_template_loads() -> None:
    t = load_template("aj_bell_bare_trust")
    assert t.id == "aj_bell_bare_trust"
    assert {s.key for s in t.sections} >= {"donor", "trustee_1", "beneficiary", "bank"}
    paths = {p for f in t.fields for p in f.path}
    assert "trustee_details[0].solely_uk_citizen" in paths


def test_every_template_path_exists_in_schema() -> None:
    from agentic_extractor.core.schema import node_at, resolved

    schema = load_schema()
    for spec in load_template("aj_bell_bare_trust").fields:
        for path in spec.path:
            assert node_at(path, resolved(schema)) is not None, path


def test_template_validation_catches_mistakes() -> None:
    base = {
        "id": "x",
        "name": "x",
        "title_options": [],
        "sections": [{"key": "a", "match": "a"}],
    }
    with pytest.raises(ValidationError, match="unknown section"):
        FormTemplate.model_validate(
            {**base, "fields": [{"path": "p", "section": "zzz", "kind": "text", "label": "l"}]}
        )
    with pytest.raises(ValidationError, match="requires `label`"):
        FormTemplate.model_validate(
            {**base, "fields": [{"path": "p", "section": "a", "kind": "text"}]}
        )


def _supplied_blocks() -> dict[str, dict[str, set[str]]]:
    """data/JSONSchema.txt as supplied: one JSON block per section, some not valid JSON (a
    ";" for ":", a missing comma, a block cut short), so read by pattern, not parsed. Each
    section's title, and every property named in it with its type(s)."""
    import re

    text = (ROOT / "data" / "JSONSchema.txt").read_text(encoding="utf-8")
    sections: dict[str, dict[str, set[str]]] = {}
    for block in re.findall(r"```json\s*(.*?)```", text, re.S):
        title = re.search(r'"title":\s*"(\w+)"', block)
        assert title, block[:80]
        found: dict[str, set[str]] = {}
        for name, typ in re.findall(r'"(\w+)"\s*[:;]\s*\{\s*"type"?\s*:\s*"(\w+)"', block):
            found.setdefault(name, set()).add(typ)
        sections[title.group(1)] = found
    return sections


def _output_types(schema: dict[str, Any], node: Any, out: dict[str, set[str]]) -> None:
    """Every property under ``node`` (refs followed), with the types it may have."""
    if isinstance(node, dict):
        if "$ref" in node:
            _output_types(schema, schema["definitions"][node["$ref"].rsplit("/", 1)[-1]], out)
        for name, prop in (node.get("properties") or {}).items():
            resolved = prop
            while isinstance(resolved, dict) and "$ref" in resolved:
                resolved = schema["definitions"][resolved["$ref"].rsplit("/", 1)[-1]]
            types = resolved.get("type", [])
            out.setdefault(name, set()).update([types] if isinstance(types, str) else types)
            _output_types(schema, prop, out)
        _output_types(schema, node.get("items"), out)


def test_the_output_schema_keeps_the_supplied_schemas_names_and_types() -> None:
    """Every property the supplied JSON Schema names is in the output schema, in its section,
    with its type (the supplied "Date" is a string with a date format)."""
    schema = json.loads(
        (ROOT / "src/agentic_extractor/forms/aj_bell_bare_trust/output.schema.json").read_text(
            encoding="utf-8"
        )
    )
    supplied = _supplied_blocks()
    assert len(supplied) == 7 and sum(len(p) for p in supplied.values()) == 66  # all read
    for title, properties in supplied.items():
        assert title in schema["definitions"], title
        ours: dict[str, set[str]] = {}
        _output_types(schema, schema["definitions"][title], ours)
        for name, types in properties.items():
            assert name in ours, f"{title}.{name} is not in the output schema"
            wanted = {"string" if t == "Date" else t for t in types}
            assert wanted <= ours[name], f"{title}.{name}: {wanted} supplied, {ours[name]} ours"
