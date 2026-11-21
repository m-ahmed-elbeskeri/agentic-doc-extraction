"""Form templates: declarative descriptions of where answers live on a form."""

from __future__ import annotations

from functools import cache
from importlib import resources
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MatchMode = Literal["prefix", "exact", "contains"]
FieldKind = Literal[
    "text", "text_right", "title", "checkbox_right", "yes_no", "digits", "signature", "derived"
]
Column = Literal["left", "right", "full"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Match(_Model):
    match: str
    mode: MatchMode = "prefix"

    def matches(self, squashed: str) -> bool:
        if self.mode == "exact":
            return squashed == self.match
        if self.mode == "contains":
            return self.match in squashed
        return squashed.startswith(self.match)


class SectionSpec(_Model):
    key: str
    match: str
    mode: MatchMode = "prefix"
    title: str = ""

    @property
    def anchor(self) -> Match:
        return Match(match=self.match, mode=self.mode)


class TitleOption(_Model):
    value: str
    span: tuple[float, float]


class VlmGroup(_Model):
    key: str
    sections: list[str]
    hints: str = ""


class FieldSpec(_Model):
    path: tuple[str, ...]
    section: str
    kind: FieldKind
    normalize: str = "text"
    label: str | None = None
    mode: MatchMode = "prefix"
    column: Column = "full"
    occurrence: int = 0
    height: float | None = None
    row_of: tuple[str, ...] = ()  # any of these (substring of the squashed row label)
    yes_label: Match | None = None
    no_label: Match | None = None
    rule: str | None = None
    rule_args: dict[str, Any] = Field(default_factory=dict)
    null_if_blank: bool = False

    @field_validator("path", "row_of", mode="before")
    @classmethod
    def _as_tuple(cls, value: Any) -> Any:
        if value is None:
            return ()
        return (value,) if isinstance(value, str) else tuple(value)

    def is_row_label(self, squashed: str) -> bool:
        return any(alt in squashed for alt in self.row_of)

    @model_validator(mode="after")
    def _check_kind(self) -> FieldSpec:
        needs_label = {"text", "text_right", "title", "checkbox_right", "digits", "signature"}
        if self.kind in needs_label and not self.label:
            raise ValueError(f"{self.path[0]}: kind={self.kind} requires `label`")
        if self.kind == "yes_no" and not (self.yes_label and self.no_label):
            raise ValueError(f"{self.path[0]}: yes_no requires yes_label and no_label")
        if self.kind == "derived" and not self.rule:
            raise ValueError(f"{self.path[0]}: derived requires `rule`")
        return self

    @property
    def label_match(self) -> Match:
        assert self.label is not None
        return Match(match=self.label, mode=self.mode)

    @property
    def primary_path(self) -> str:
        return self.path[0]


class Defaults(_Model):
    value_height: float = 0.042
    column_split: float = 0.5
    label_indent: float = 0.03
    max_answer_chars: int = 60  # longer lines are printed instructions, not answers
    column_tolerance: float = 0.03


class FormTemplate(_Model):
    id: str
    name: str
    footer: Match | None = None
    defaults: Defaults = Field(default_factory=Defaults)
    title_options: list[TitleOption]
    sections: list[SectionSpec]
    vlm_groups: list[VlmGroup] = Field(default_factory=list)
    fields: list[FieldSpec]

    @model_validator(mode="after")
    def _check_refs(self) -> FormTemplate:
        keys = {s.key for s in self.sections}
        for spec in self.fields:
            if spec.section not in keys:
                raise ValueError(f"{spec.primary_path}: unknown section {spec.section!r}")
        for group in self.vlm_groups:
            unknown = set(group.sections) - keys
            if unknown:
                raise ValueError(f"vlm group {group.key}: unknown sections {sorted(unknown)}")
        return self

    def section(self, key: str) -> SectionSpec:
        return next(s for s in self.sections if s.key == key)

    def label_vocabulary(self) -> list[Match]:
        """Every printed label - used to stop answer zones swallowing the next label."""
        vocab = [f.label_match for f in self.fields if f.label]
        vocab += [Match(match=alt, mode="contains") for f in self.fields for alt in f.row_of]
        return vocab


@cache
def load_template(name_or_path: str) -> FormTemplate:
    path = Path(name_or_path)
    if path.suffix in {".yaml", ".yml"} and path.exists():
        text = path.read_text(encoding="utf-8")
    else:
        text = (
            resources.files("agentic_extractor.resources.templates")
            .joinpath(f"{name_or_path}.yaml")
            .read_text(encoding="utf-8")
        )
    return FormTemplate.model_validate(yaml.safe_load(text))
