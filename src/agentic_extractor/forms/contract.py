"""What each form's output is, as code: the contract a template's extraction must meet.

A form has two halves. Its *layout* (sections, printed labels, answer zones, tick boxes) is
data: the YAML template in the form's package (``template.yaml``), read by every reading agent.
Its *output contract* is code, gathered here in one :class:`FormContract` per template id:

* the JSON Schema the output must satisfy;
* the typed domain model, for the formats the schema leaves implicit;
* the business rules, and the issue codes only they raise;
* the settings of those rules (a :class:`FormSettings` model, set under
  ``validation.<template_id>:``);
* the words the web app shows for its field names;
* the typed BAML functions of its sections, for ``vlm.provider: baml``.

The pipeline finds the contract from the template (``DocumentState.form``), and
``template.load_template`` finds a bundled template through its contract, so supporting a new
form means one package in ``forms/`` that calls :func:`register_form` (see
:mod:`agentic_extractor.forms.aj_bell_bare_trust`), found without any edit elsewhere, or one in
another distribution with a plug-in entry point (:mod:`agentic_extractor.plugins`).
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import date
from enum import StrEnum
from functools import cached_property, lru_cache
from importlib.resources.abc import Traversable
from pathlib import Path
from typing import Any, Self

import yaml
from jsonschema import Draft7Validator
from pydantic import BaseModel, ConfigDict, ValidationError

from agentic_extractor.config import ValidationConfig
from agentic_extractor.core.records import ADVISORY, AnyCode, IssueCode, Kind, Severity
from agentic_extractor.core.template import FormTemplate, parse_template
from agentic_extractor.files import FileVersion, file_version
from agentic_extractor.loading import ConfigError, MissingFile, validation_summary
from agentic_extractor.plugins import load_plugins
from agentic_extractor.reading.derived_rules import derived_rule, derived_rules
from agentic_extractor.reading.kinds import field_kind, field_kinds_registered
from agentic_extractor.reading.normalize import NORMALIZERS  # noqa: F401  (registers the built-in kinds)


@dataclass(frozen=True, slots=True)
class Finding:
    """What a business rule found; the validation agent records it as an issue."""

    severity: Severity
    code: AnyCode  # an IssueCode, or one of the form's own codes
    message: str
    path: str
    reviewable: bool = False  # True: a reviewer looking at the crop may resolve it


@dataclass(frozen=True, slots=True)
class RuleInputs:
    """What a form's rules are given: the document the candidates make, and what the reading
    agents found (the answer boxes located, the template sections found)."""

    doc: dict[str, Any]
    config: ValidationConfig
    today: date
    located: frozenset[str] = frozenset()
    sections_found: frozenset[str] = frozenset()


FieldRules = Callable[[str, Any, Kind, ValidationConfig], Iterator[Finding]]


def no_field_rules(
    path: str, value: Any, kind: Kind, config: ValidationConfig
) -> Iterator[Finding]:
    """For a form with no checks on single values beyond the generic ones."""
    yield from ()


class FormSettings(BaseModel):
    """The settings of a form's rules: none here. A form subclasses this with its own fields
    and defaults; they are set under ``validation.<template_id>:`` in a profile or with
    ``--set validation.<template_id>.<key>=...``, and the form's rules read them with
    :meth:`from_config`. Each form has its own namespace, so two forms may use one name."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    @classmethod
    def from_config(cls, config: ValidationConfig) -> Self:
        """This form's settings from the ``validation`` section (which holds every form's, each
        under its template id): those of the first registered form whose settings these are."""
        given = config.model_extra or {}
        for contract in _FORMS.values():
            if contract.settings is cls and isinstance(given.get(contract.template_id), dict):
                return cls.model_validate(given[contract.template_id])
        return cls()


@dataclass(frozen=True)
class FormContract:
    template_id: str
    schema_resource: Traversable  # the output JSON Schema (a file in the form's package)
    model: type[BaseModel]
    rules: Callable[[RuleInputs], Iterator[Finding]]
    # Checks on one value at a time, beyond the generic ones (a date in the future).
    field_rules: FieldRules = no_field_rules
    # The issue codes only this form's rules raise, beside the generic IssueCode.
    codes: type[StrEnum] | None = None
    # The settings its rules read (see FormSettings).
    settings: type[FormSettings] = FormSettings
    # The web app's words for field names: labels for path parts, and acronyms to capitalise.
    labels: dict[str, str] = field(default_factory=dict)
    acronyms: tuple[str, ...] = ()
    # Its layout (``pipeline.template: <template_id>`` loads it); None: given as a YAML path.
    template_resource: Traversable | None = None
    # Each extraction request (``extract_<section>``) and the typed BAML function that answers
    # it (``baml_src/``), read by the BAML provider.
    baml_functions: Mapping[str, str] = field(default_factory=dict)
    # What each of the form's own codes means, in a few words: shown to a reviewing model
    # beside the code (the generic codes' are ``records.MEANING``). Every code needs one.
    meanings: Mapping[str, str] = field(default_factory=dict)
    # Its codes that are advisory: shown to a person, but no reason on their own to stop the
    # document going through (see ``records.ADVISORY``).
    advisory: frozenset[str] = frozenset()
    # The fields whose errors matter most (identity, money, consent): glob patterns over output
    # paths (``*`` within one segment). The eval's critical-field accuracy uses them, unless a
    # dataset names its own, and a repair to one is always flagged for a person.
    critical_fields: tuple[str, ...] = ()

    @property
    def advisory_codes(self) -> frozenset[str]:
        """Every advisory code for this form: the generic ones and its own."""
        return ADVISORY | self.advisory

    @cached_property
    def schema(self) -> dict[str, Any]:
        schema: dict[str, Any] = json.loads(self.schema_resource.read_text(encoding="utf-8"))
        Draft7Validator.check_schema(schema)
        return schema


class UnknownForm(KeyError):
    """No contract is registered for a template id: the user's to fix (a template YAML whose
    form is not installed), so the CLI reports it in one line."""

    def __str__(self) -> str:  # KeyError would quote the whole message
        return str(self.args[0])


_FORMS: dict[str, FormContract] = {}


def register_form(contract: FormContract, *, replace: bool = False) -> None:
    """Make ``contract`` the output contract of its template. A template id already taken is
    an error (a copied form package that kept its id would silently replace the original)
    unless ``replace`` is set."""
    if contract.template_id in _FORMS and not replace:
        raise ValueError(
            f"a form with template id {contract.template_id!r} is already registered: give the "
            "new form its own id (and package name), or pass replace=True"
        )
    generic = {c.value for c in IssueCode}
    clash = sorted(c.value for c in contract.codes or () if c.value in generic)
    if clash:
        raise ValueError(f"{contract.template_id}: codes {clash} are already generic IssueCodes")
    unexplained = sorted(c.value for c in contract.codes or () if c.value not in contract.meanings)
    if unexplained:
        raise ValueError(f"{contract.template_id}: codes {unexplained} have no meaning")
    unknown = sorted(contract.advisory - {c.value for c in contract.codes or ()})
    if unknown:
        raise ValueError(f"{contract.template_id}: advisory codes {unknown} are not its codes")
    _FORMS[contract.template_id] = contract


def form_contract(template_id: str) -> FormContract:
    load_plugins()
    found = _FORMS.get(template_id)
    if found is None:
        raise UnknownForm(
            f"no output contract for template {template_id!r}; see forms.register_form"
        )
    return found


def forms() -> list[FormContract]:
    """Every registered contract (plug-ins loaded first)."""
    load_plugins()
    return list(_FORMS.values())


def _forms_with_settings() -> dict[str, type[FormSettings]]:
    load_plugins()
    return {c.template_id: c.settings for c in _FORMS.values() if c.settings.model_fields}


def validation_settings(given: Mapping[str, Any]) -> dict[str, Any]:
    """The ``validation`` section: every registered form's settings under its template id
    (``validation.<template_id>.<key>``), with its model's defaults for those not ``given``.
    A key that is not a form with settings, or a setting its form does not have, is an error."""
    forms_with = _forms_with_settings()
    unknown = sorted(
        k for k, v in given.items() if k not in forms_with or not isinstance(v, Mapping)
    )
    if unknown:
        raise ValueError(
            f"validation.{unknown[0]}: not a form with settings; set validation.<form>.<key> "
            f"(forms: {', '.join(forms_with) or 'none'})"
        )
    return {
        template_id: model.model_validate(dict(given.get(template_id, {}))).model_dump()
        for template_id, model in forms_with.items()
    }


def load_template(name_or_path: str) -> FormTemplate:
    """A template by YAML path, or by the id of a registered form that bundles one (its
    :attr:`FormContract.template_resource`), with every ``rule:`` it names checked against the
    derived-rule registry, so a misspelt rule fails here, not halfway through a run."""
    path = Path(name_or_path)
    if path.suffix in {".yaml", ".yml"}:  # a file the user named: say if it is not there
        if not path.is_file():
            raise MissingFile(f"template file {name_or_path} does not exist")
        return _template_file(file_version(path), name_or_path)
    try:
        bundled = form_contract(name_or_path).template_resource
    except UnknownForm:
        bundled = None
    if bundled is None or not bundled.is_file():
        raise MissingFile(f"no bundled template {name_or_path!r} (or give a .yaml path)")
    # Parsed once per text (parse_template is cached); its rules checked each time, cheaply.
    return _checked(_parsed(bundled.read_text(encoding="utf-8"), name_or_path))


def _parsed(text: str, name: str) -> FormTemplate:
    """A template's YAML text, parsed; :class:`ConfigError` naming the template if it is not a
    template."""
    try:
        return parse_template(text)
    except yaml.YAMLError as exc:
        raise ConfigError(f"template {name} is not valid YAML: {str(exc).splitlines()[0]}") from exc
    except ValidationError as exc:
        raise ConfigError(f"template {name}: {validation_summary(exc, 'the template')}") from exc


@lru_cache(maxsize=32)
def _template_file(version: FileVersion, name: str) -> FormTemplate:
    """A template file, read, parsed and checked once per version of the file."""
    return _checked(_parsed(Path(version[0]).read_text(encoding="utf-8"), name))


def _checked(template: FormTemplate) -> FormTemplate:
    """``template``, with every ``rule:`` it names checked against the derived-rule registry
    and every kind (``normalize:``) against the field kinds registered."""
    for spec in template.fields:
        if field_kind(spec.normalize) is None:
            raise ConfigError(
                f"{spec.path[0]}: unknown field kind {spec.normalize!r}; registered: "
                f"{field_kinds_registered()} (a form registers its own with register_kind)"
            )
        if spec.rule and derived_rule(spec.rule) is None:
            raise ConfigError(
                f"{spec.path[0]}: unknown derived rule {spec.rule!r}; registered: {derived_rules()}"
            )
    return template
