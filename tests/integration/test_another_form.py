"""Supporting another form, end to end: a made-up one-page membership form, with its own
layout (a template), output contract (a JSON Schema and a typed model), business rule and
issue code with its meaning, registered with ``register_form``, extracted by the unchanged
``ExtractionPipeline`` and scored by a one-case eval suite. Nothing here is AJ Bell's."""

from __future__ import annotations

import json
import re
import time
from collections.abc import Iterator
from datetime import date
from enum import StrEnum
from pathlib import Path
from typing import Any

import pymupdf
import pytest
import yaml
from pydantic import BaseModel, ConfigDict

from agentic_extractor import ExtractionPipeline
from agentic_extractor.config import Settings
from agentic_extractor.core.records import Severity
from agentic_extractor.core.schema import validate_document
from agentic_extractor.evaluation import Suite, run_suite
from agentic_extractor.forms import Finding, FormContract, RuleInputs, register_form
from agentic_extractor.forms import contract as contracts
from agentic_extractor.reading import kinds
from agentic_extractor.reading.glyphs import Normalized
from agentic_extractor.reading.kinds import register_kind

FORM_ID = "club_membership"
MEMBER_NUMBER = "club_member_number"  # a field kind of the form's own (reading/kinds.py)

TEMPLATE = {
    "id": FORM_ID,
    "name": "Chess club membership form",
    "title_options": [],
    "sections": [{"key": "member", "match": "sectionamember", "title": "Section A - Member"}],
    "fields": [
        {"path": "member.full_name", "section": "member", "kind": "text", "label": "fullname",
         "normalize": "name"},
        {"path": "member.date_of_birth", "section": "member", "kind": "text",
         "label": "dateofbirth", "normalize": "date"},
        {"path": "member.email_address", "section": "member", "kind": "text",
         "label": "emailaddress", "normalize": "email"},
        {"path": "member.membership_number", "section": "member", "kind": "text",
         "label": "membershipnumber", "normalize": MEMBER_NUMBER},
    ],
}  # fmt: skip

SCHEMA = {
    "$schema": "http://json-schema.org/draft-07/schema#",
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "member": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "full_name": {"type": "string"},
                "date_of_birth": {"type": "string", "format": "date"},
                "email_address": {"type": "string"},
                "membership_number": {"type": "string", "pattern": "^CC-[0-9]{4}$"},
            },
        }
    },
}

BORN = date(date.today().year - 10, 3, 14)  # a junior member, whatever the year

# What the form says, top to bottom (PDF points from the top of an A4 page).
LINES = [
    (60, "Chess club membership form"),
    (110, "Section A - Member"),
    (150, "Full name"),
    (172, "José Müller"),
    (220, "Date of birth"),
    (242, BORN.strftime("%d/%m/%Y")),
    (290, "Email address"),
    (312, "jose@chessclub.org"),
    (360, "Membership number"),
    (382, "cc 42"),  # written loosely: the kind's normaliser writes it as the club does
]
EXPECTED = {
    "member": {
        "full_name": "José Müller",
        "date_of_birth": BORN.isoformat(),
        "email_address": "jose@chessclub.org",
        "membership_number": "CC-0042",
    }
}


class Member(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str | None = None
    date_of_birth: date | None = None
    email_address: str | None = None
    membership_number: str | None = None


class Membership(BaseModel):
    model_config = ConfigDict(extra="forbid")
    member: Member | None = None


def norm_member_number(raw: Any, _cfg: Any) -> Normalized:
    """The club's own kind: "cc 42" is member CC-0042; no digits, no number."""
    digits = re.sub(r"\D", "", str(raw))
    return Normalized(f"CC-{int(digits):04d}" if digits else str(raw), ok=bool(digits))


def canonical_member_number(text: str) -> Any:
    """Compared by the number alone: "CC-0042" and "cc42" are one member."""
    digits = re.sub(r"\D", "", text)
    return int(digits) if digits else text


class ClubCode(StrEnum):
    MEMBER_UNDER_16 = "MEMBER_UNDER_16"


def club_rules(inputs: RuleInputs) -> Iterator[Finding]:
    """A junior member needs a parent's signature: flag anyone under 16."""
    born = str(inputs.doc.get("member", {}).get("date_of_birth", ""))
    if born and (inputs.today - date.fromisoformat(born)).days < 16 * 365:
        yield Finding(
            Severity.WARNING,
            ClubCode.MEMBER_UNDER_16,
            "the member is under 16",
            "member.date_of_birth",
        )


@pytest.fixture
def club_form(tmp_path: Path) -> Iterator[Path]:
    """The form's files in ``tmp_path`` (the template's path is returned) and its contract
    registered for the test."""
    new_pdf: Any = pymupdf.open  # PyMuPDF is untyped
    pdf = new_pdf()
    page = pdf.new_page(width=595, height=842)
    for y, text in LINES:
        page.insert_text((60, y), text, fontsize=11, fontname="helv")
    pdf.save(tmp_path / "membership.pdf")
    pdf.close()
    (tmp_path / "membership.golden.json").write_text(json.dumps(EXPECTED), encoding="utf-8")
    schema = tmp_path / "membership.schema.json"
    schema.write_text(json.dumps(SCHEMA), encoding="utf-8")
    template = tmp_path / "membership.template.yaml"
    template.write_text(yaml.safe_dump(TEMPLATE, allow_unicode=True), encoding="utf-8")
    register_kind(MEMBER_NUMBER, norm_member_number, canonical_member_number, replace=True)
    register_form(
        FormContract(
            template_id=FORM_ID,
            schema_resource=schema,
            model=Membership,
            rules=club_rules,
            codes=ClubCode,
            meanings={"MEMBER_UNDER_16": "the member is too young to join without a parent"},
        )
    )
    yield template
    contracts.FORMS._items.pop(FORM_ID, None)
    kinds.KINDS._items.pop(MEMBER_NUMBER, None)


@pytest.fixture
def club_settings(settings: Settings, club_form: Path) -> Settings:
    """Settings for extracting a club form directly (no suite to say which form it is)."""
    settings.pipeline.template = str(club_form)
    return settings


def test_another_form_is_extracted_by_the_unchanged_pipeline(
    club_settings: Settings, club_form: Path
) -> None:
    result = ExtractionPipeline(club_settings).run(club_form.parent / "membership.pdf")
    assert result.state.form.template_id == FORM_ID
    assert result.document == EXPECTED
    assert validate_document(result.document, result.state.form.schema) == []
    found = {i["code"]: i for i in result.issues}
    assert found["MEMBER_UNDER_16"]["path"] == "member.date_of_birth"


def _club_suite(club_form: Path) -> Path:
    suite_file = club_form.parent / "suite.yaml"
    suite_file.write_text(
        yaml.safe_dump(
            {
                "name": "chess-club",
                "template": club_form.name,  # the suite says which form its cases are
                "critical_fields": ["member.full_name", "member.date_of_birth"],
                "cases": [
                    {
                        "id": "junior-member",
                        "input": "membership.pdf",
                        "golden": "membership.golden.json",
                        "thresholds": {"rules": {"min_f1": 1.0, "max_silent_errors": 0}},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    return suite_file


def test_another_form_has_its_own_one_case_eval_suite(settings: Settings, club_form: Path) -> None:
    """The profile names no form: the suite's `template:` decides what the cases are read as."""
    result = run_suite(Suite.load(_club_suite(club_form)), settings)
    case: dict[str, Any] = result.to_dict()["cases"][0]
    assert result.passed, case
    assert case["metrics"]["f1"] == 1.0


def test_a_forms_own_field_kind_normalises_and_scores_its_values(
    club_settings: Settings, club_form: Path
) -> None:
    """Read "cc 42", written "CC-0042"; compared by the number, so "cc42" would match too."""
    from agentic_extractor.evaluation.compare import canonical

    result = ExtractionPipeline(club_settings).run(club_form.parent / "membership.pdf")
    assert result.document["member"]["membership_number"] == "CC-0042"
    assert canonical(MEMBER_NUMBER, "cc42") == canonical(MEMBER_NUMBER, "CC-0042") == 42


def test_a_template_naming_a_kind_no_one_registered_is_refused(club_form: Path) -> None:
    from agentic_extractor.errors import ConfigError
    from agentic_extractor.forms import load_template

    template = yaml.safe_load(club_form.read_text(encoding="utf-8"))
    template["fields"][0]["normalize"] = "no_such_kind"
    typo = club_form.with_name("typo.template.yaml")
    typo.write_text(yaml.safe_dump(template), encoding="utf-8")
    with pytest.raises(ConfigError, match="unknown field kind 'no_such_kind'"):
        load_template(str(typo))


def test_a_profile_naming_another_form_than_the_suite_is_refused(
    settings: Settings, club_form: Path
) -> None:
    from agentic_extractor.errors import ConfigError
    from agentic_extractor.forms import form_contract

    bundled = form_contract("aj_bell_bare_trust").template_resource
    assert bundled is not None
    settings.pipeline.template = str(bundled)  # another form, named as a profile would
    with pytest.raises(ConfigError, match="is of the form 'club_membership'"):
        run_suite(Suite.load(_club_suite(club_form)), settings)


def test_the_default_profile_runs_a_suite_of_another_form(club_form: Path, tmp_path: Path) -> None:
    """configs/default.yaml writes out every default, the form included: naming the default
    form is not choosing one, so a suite of another form still runs with it."""
    from agentic_extractor.loading import load_settings

    settings = load_settings(
        Path(__file__).resolve().parents[2] / "configs" / "default.yaml",
        {"ocr": {"cache_dir": str(tmp_path / "ocr")}, "vlm": {"cache_dir": None}},
        environ={},
    )
    assert "template" in settings.pipeline.model_fields_set
    result = run_suite(Suite.load(_club_suite(club_form)), settings)
    assert result.passed, result.to_dict()["cases"][0]["failures"]


def test_the_cli_and_the_api_evaluate_a_suite_of_another_form(
    club_form: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("fastapi", reason="needs the server extra")
    from fastapi.testclient import TestClient

    from agentic_extractor.cli import main
    from agentic_extractor.server import create_app

    suite_file = _club_suite(club_form)
    args = ["eval", "--suite", str(suite_file), "--set", f"ocr.cache_dir={tmp_path / 'ocr'}"]
    assert main([*args, "--out-dir", str(tmp_path / "cli")]) == 0

    project = club_form.parent
    for folder in ("configs", "data"):
        (project / folder).mkdir(exist_ok=True)
    (project / "configs" / "offline.yaml").write_text("pipeline: {strategy: rules}\n", "utf-8")
    monkeypatch.setenv("AGX_SUITE", str(suite_file))
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(tmp_path / "ocr"))
    with TestClient(create_app(project, job_workers=1)) as client:
        queued = client.post("/api/eval", json={"profile": "offline.yaml"})
        assert queued.status_code == 202, queued.text
        for _ in range(200):
            job = client.get(f"/api/jobs/{queued.json()['id']}").json()
            if job["status"] != "queued" and job["status"] != "running":
                break
            time.sleep(0.05)
    assert job["status"] == "done", job
    assert job["result"]["passed"] and job["result"]["cases"][0]["metrics"]["f1"] == 1.0
