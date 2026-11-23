"""Each form's output contract is found from its template and used by every agent."""

from __future__ import annotations

import pkgutil
import re
from collections.abc import Iterator
from dataclasses import replace
from enum import StrEnum
from pathlib import Path

import pytest
import yaml

import agentic_extractor.forms as forms_package
from agentic_extractor.agents import RulesExtractionAgent, ValidationAgent
from agentic_extractor.config import Settings
from agentic_extractor.core.records import IssueCode, Severity
from agentic_extractor.errors import ConfigError
from agentic_extractor.forms import (
    Finding,
    FormSettings,
    RuleInputs,
    contract,
    form_contract,
    forms,
    load_template,
    register_form,
)
from agentic_extractor.forms.aj_bell_bare_trust import BareTrustSettings
from agentic_extractor.loading import load_settings
from agentic_extractor.reading.derived_rules import Derived, derived_rule, register_derived_rule
from agentic_extractor.registries import check_settings
from tests.conftest import issue_codes, make_state


def test_an_unknown_template_has_no_contract() -> None:
    with pytest.raises(KeyError, match="register_form"):
        form_contract("no_such_form")


def test_the_validator_runs_the_rules_of_the_documents_form() -> None:
    original = form_contract("aj_bell_bare_trust")

    def only_rule(inputs: RuleInputs) -> Iterator[Finding]:
        yield Finding(
            Severity.WARNING, IssueCode.NOT_SIGNED, "from this form", "donor_details.surname"
        )

    register_form(replace(original, rules=only_rule), replace=True)
    try:
        state = make_state({"donor_details.surname": ("Doe", "name")})
        ValidationAgent()(state)
        assert issue_codes(state)["NOT_SIGNED"] == {"donor_details.surname"}
    finally:
        register_form(original, replace=True)


def test_the_contract_carries_the_forms_schema_and_vocabulary() -> None:
    form = form_contract("aj_bell_bare_trust")
    assert "donor_details" in form.schema["properties"]
    assert "hmrc" in form.acronyms and form.labels["not_born_in_uk"] == "Non-UK"


def test_a_form_bundles_its_layout_and_load_template_finds_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    form = form_contract("aj_bell_bare_trust")
    assert form.template_resource is not None
    assert load_template("aj_bell_bare_trust").id == "aj_bell_bare_trust"
    # Another form's layout is found through its contract, by its id.
    layout = yaml.safe_load(form.template_resource.read_text(encoding="utf-8"))
    other = tmp_path / "layout.yaml"
    other.write_text(yaml.safe_dump({**layout, "id": "other_form"}), encoding="utf-8")
    monkeypatch.setitem(
        contract.FORMS._items,
        "other_form",
        replace(form, template_id="other_form", template_resource=other),
    )
    assert load_template("other_form").id == "other_form"
    with pytest.raises(FileNotFoundError, match="no bundled template 'no_such_form'"):
        load_template("no_such_form")
    monkeypatch.setitem(contract.FORMS._items, "no_layout", replace(form, template_resource=None))
    with pytest.raises(FileNotFoundError, match="no bundled template 'no_layout'"):
        load_template("no_layout")


def test_a_form_package_is_found_without_being_named_and_imports_no_provider() -> None:
    """forms/ discovers its subpackages; the dependency runs from vlm/ to forms/, never back."""
    package = Path(forms_package.__file__).parent
    found = {m.name for m in pkgutil.iter_modules([str(package)]) if m.ispkg}
    assert "aj_bell_bare_trust" in found and found <= {f.template_id for f in forms()}
    init = (package / "__init__.py").read_text(encoding="utf-8")
    assert not re.search(r"^\s*(from|import)\s.*aj_bell_bare_trust", init, re.MULTILINE)
    sources = [p.read_text(encoding="utf-8") for p in package.rglob("*.py")]
    assert not [s for s in sources if "agentic_extractor.vlm" in s]
    assert form_contract("aj_bell_bare_trust").baml_functions["extract_donor_details"]


def test_a_forms_own_codes_may_not_reuse_a_generic_one() -> None:
    class Clashing(StrEnum):
        NOT_SIGNED = "NOT_SIGNED"

    original = form_contract("aj_bell_bare_trust")
    with pytest.raises(ValueError, match="NOT_SIGNED"):
        register_form(replace(original, template_id="clashing_form", codes=Clashing))


def test_the_forms_settings_are_set_under_validation() -> None:
    settings = load_settings(
        overrides=["validation.aj_bell_bare_trust.trustee_min_age=21"], environ={}
    )
    assert BareTrustSettings.from_config(settings.validation).trustee_min_age == 21
    defaults = check_settings(Settings()).validation.model_dump()["aj_bell_bare_trust"]
    assert defaults["beneficiary_max_age"] == 18  # the form's default, filled in
    # A key that is not a form, or a setting the form does not have, is refused.
    for wrong in ("validation.trustee_min_age=21", "validation.aj_bell_bare_trust.shoe_size=9"):
        with pytest.raises(ConfigError):
            check_settings(load_settings(overrides=[wrong], environ={}))


def test_two_forms_may_use_one_setting_name_each_in_its_own_namespace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    class OtherSettings(FormSettings):
        trustee_min_age: int = 30

    other = replace(form_contract("aj_bell_bare_trust"), template_id="other_form")
    monkeypatch.setitem(contract.FORMS._items, "other_form", replace(other, settings=OtherSettings))
    settings = check_settings(
        load_settings(overrides=["validation.other_form.trustee_min_age=40"], environ={})
    )
    assert OtherSettings.from_config(settings.validation).trustee_min_age == 40
    assert BareTrustSettings.from_config(settings.validation).trustee_min_age == 18
    # A higher layer wins, key by key, as in every section.
    profile = tmp_path / "p.yaml"
    profile.write_text(
        "validation:\n  aj_bell_bare_trust:\n    beneficiary_max_age: 16\n", encoding="utf-8"
    )
    over = ["validation.aj_bell_bare_trust.beneficiary_max_age=17"]
    layered = check_settings(load_settings(profile, overrides=over, environ={}))
    assert BareTrustSettings.from_config(layered.validation).beneficiary_max_age == 17


def test_a_form_can_register_a_derived_rule() -> None:
    state = make_state()
    spec = next(f for f in state.template.fields if f.kind == "derived")
    original = derived_rule(spec.rule or "")
    assert original is not None
    with pytest.raises(ValueError, match="already registered"):  # a taken name, by mistake
        register_derived_rule(spec.rule or "", original)
    register_derived_rule(
        spec.rule or "", lambda spec, state: Derived(True, 0.5, "from the form"), replace=True
    )
    try:
        assert RulesExtractionAgent()._derive(spec, state)
        assert state.candidates[spec.primary_path].notes == ["from the form"]
    finally:
        register_derived_rule(spec.rule or "", original, replace=True)


def test_a_taken_template_id_is_refused_unless_replacing() -> None:
    original = form_contract("aj_bell_bare_trust")
    with pytest.raises(ValueError, match="already registered"):
        register_form(original)
    register_form(original, replace=True)  # explicitly: allowed
    assert form_contract("aj_bell_bare_trust") is original


def test_a_forms_codes_each_need_a_meaning() -> None:
    """A reviewing model is shown each flag's code and what it means: a code without a
    meaning is refused when the form registers."""
    original = form_contract("aj_bell_bare_trust")
    assert set(original.meanings) == {c.value for c in original.codes or ()}
    with pytest.raises(ValueError, match="have no meaning"):
        register_form(replace(original, template_id="mute_form", meanings={}))


def test_a_review_request_shows_a_form_codes_meaning() -> None:
    from agentic_extractor.agents import VlmReviewAgent
    from agentic_extractor.core.records import BBox, Issue
    from agentic_extractor.forms.aj_bell_bare_trust import BareTrustCode
    from tests.conftest import FakeVlm

    path = "donor_details.national_insurance_number"
    state = make_state(
        {path: ("NI234567A", "nino")}, pages=1, boxes={path: BBox(0.1, 0.1, 0.3, 0.2)}
    )
    code = BareTrustCode.NINO_PREFIX_NOT_ISSUED
    state.issues.append(Issue(Severity.WARNING, code, "prefix", path, "validation", True))
    request, _ = VlmReviewAgent(FakeVlm(lambda r: {})).reader.build_request([path], state)
    assert "NINO_PREFIX_NOT_ISSUED: an NI number starts with a prefix HMRC never issues" in (
        request.prompt
    )


def test_a_template_that_does_not_load_is_a_mistake_naming_it(tmp_path: Path) -> None:
    from agentic_extractor.errors import ConfigError
    from agentic_extractor.forms import load_template

    broken = tmp_path / "broken.yaml"
    broken.write_text("id: x\nname: y\n", encoding="utf-8")
    with pytest.raises(ConfigError, match=r"template .*broken\.yaml: \w+: Field required"):
        load_template(str(broken))


def test_a_raw_pydantic_error_is_a_bug_not_a_users_mistake() -> None:
    """Only the loaders turn errors into ConfigError; one from anywhere else keeps its
    traceback."""
    from pydantic import BaseModel, ValidationError

    from agentic_extractor.errors import USER_MISTAKES

    class Strict(BaseModel):
        n: int

    with pytest.raises(ValidationError) as caught:
        Strict.model_validate({"n": "x"})
    assert not isinstance(caught.value, USER_MISTAKES)
    assert not isinstance(FileNotFoundError("x"), USER_MISTAKES)
