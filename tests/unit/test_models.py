"""The Pydantic domain model must stay structurally identical to the JSON-Schema contract."""

from __future__ import annotations

from typing import Any, get_args

import pytest
from pydantic import BaseModel, ValidationError

from agentic_extractor.core.schema import resolve_refs
from agentic_extractor.forms import form_contract
from agentic_extractor.forms.aj_bell_bare_trust.model import BareTrustApplication


def _model_class(annotation: Any) -> type[BaseModel] | None:
    for arg in (annotation, *get_args(annotation)):
        for inner in (arg, *get_args(arg)):
            if isinstance(inner, type) and issubclass(inner, BaseModel):
                return inner
    return None


def _schema_paths(node: dict[str, Any], prefix: str = "") -> set[str]:
    if node.get("type") == "array":
        return _schema_paths(node["items"], prefix + "[]")
    if node.get("type") == "object":
        out: set[str] = set()
        for key, child in node.get("properties", {}).items():
            out |= _schema_paths(child, f"{prefix}.{key}" if prefix else key)
        return out
    return {prefix}


def _model_paths(model: type[BaseModel], prefix: str = "") -> set[str]:
    out: set[str] = set()
    for name, field in model.model_fields.items():
        path = f"{prefix}.{name}" if prefix else name
        nested = _model_class(field.annotation)
        is_list = "list[" in str(field.annotation)
        if nested is not None:
            out |= _model_paths(nested, path + ("[]" if is_list else ""))
        else:
            out.add(path)
    return out


def test_model_and_contract_have_identical_structure() -> None:
    schema = form_contract("aj_bell_bare_trust").schema
    schema = resolve_refs(schema, schema)
    assert _model_paths(BareTrustApplication) == _schema_paths(schema)


def test_golden_documents_validate_and_roundtrip(full_golden: Any, small_golden: Any) -> None:
    for doc in (full_golden, small_golden):
        model = BareTrustApplication.model_validate(doc)
        dumped = model.model_dump(mode="json", exclude_unset=True)
        assert dumped == doc  # explicit nulls kept, absent keys stay absent


@pytest.mark.parametrize(
    ("patch", "error"),
    [
        ({"nominated_bank_account": {"sort_code": "010203"}}, "pattern"),
        ({"nominated_bank_account": {"account_number": "2088765"}}, "pattern"),
        ({"donor_details": {"date_of_birth": "1/1/1980"}}, "date"),
        ({"donor_details": {"title": "Sir"}}, "literal"),
        ({"donor_details": {"surname": None}}, "null is not allowed"),
        ({"donor_details": {"shoe_size": 9}}, "extra"),
    ],
)
def test_domain_constraints(patch: dict[str, Any], error: str) -> None:
    with pytest.raises(ValidationError, match=f"(?i){error}"):
        BareTrustApplication.model_validate(patch)


def test_nullable_fields_accept_null() -> None:
    BareTrustApplication.model_validate(
        {
            "beneficiary_details": {"national_insurance_number": None},
            "trustee_details": [{"existing_account_number": None}],
        }
    )


def test_baml_types_match_the_pydantic_model() -> None:
    """BAML is a third copy of the schema (baml_src/application.baml); keep it in lockstep."""
    pytest.importorskip("baml_py")
    from agentic_extractor.forms.aj_bell_bare_trust import model as models
    from agentic_extractor.vlm.baml_client import types as baml_types

    names = [
        "TrustRegistrationDetails",
        "DonorDetails",
        "TrusteeNonUk",
        "TrusteeDetails",
        "BeneficiaryNonUk",
        "BeneficiaryDetails",
        "NominatedBankAccount",
        "SecurityQuestions",
        "SecurityInformation",
        "TrusteeSignature",
        "DataPrivacyStatement",
    ]
    for name in names:
        ours = set(getattr(models, name).model_fields)
        theirs = set(getattr(baml_types, name).model_fields)
        assert ours == theirs, (
            f"{name}: only in pydantic {ours - theirs}, only in BAML {theirs - ours}"
        )
    assert [t.value for t in baml_types.Title] == ["Dr", "Mr", "Mrs", "Miss", "Ms", "Other"]
