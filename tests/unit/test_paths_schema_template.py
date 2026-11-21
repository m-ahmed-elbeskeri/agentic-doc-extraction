from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from agentic_extractor.core.paths import flatten, get_path, parse_path, set_path
from agentic_extractor.core.schema import (
    resolve_refs,
    section_schema,
    to_llm_schema,
    validate_document,
)
from agentic_extractor.core.template import FormTemplate
from agentic_extractor.forms import form_contract, load_template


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
    assert "null" in item["properties"]["surname"]["type"]
    assert None in item["properties"]["title"]["enum"]
    assert "format" not in str(llm)  # moved into descriptions
    nested = item["properties"]["not_born_in_uk"]
    assert nested["type"] == "object" and nested["additionalProperties"] is False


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
    from agentic_extractor.core.document import _node_for

    schema = load_schema()
    for spec in load_template("aj_bell_bare_trust").fields:
        for path in spec.path:
            assert _node_for(path, resolve_refs(schema, schema)) is not None, path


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
