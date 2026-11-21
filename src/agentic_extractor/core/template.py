"""Form templates: declarative descriptions of where answers live on a form."""

from __future__ import annotations

from functools import lru_cache
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from agentic_extractor.core.records import Kind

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
    label: str = ""  # a short name for lists and menus ("Trustee 1"); the title if not given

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
    normalize: Kind = "text"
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

    @property
    def yes_no_labels(self) -> tuple[Match, Match]:
        """A yes/no field's Yes and No labels (a template without both does not load)."""
        if self.yes_label is None or self.no_label is None:
            raise ValueError(f"{self.path[0]} is not a yes/no field")
        return self.yes_label, self.no_label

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
    """The form's geometry, in fractions of the page (1.0 = full width or height): where an
    answer sits relative to its printed label. The defaults were measured on the AJ Bell form;
    another form sets its own under ``defaults:`` in its template."""

    value_height: float = 0.042
    column_split: float = 0.5
    label_indent: float = 0.03
    max_answer_chars: int = 60  # longer lines are printed instructions, not answers
    column_tolerance: float = 0.03
    # A written answer: at least this tall beside a short label; starts just inside the label.
    min_line_half_height: float = 0.012
    label_overlap: float = 0.002
    # Tick boxes: this far above and below the label's centre line; right of the label (gap,
    # then reach), or left of a Yes/No ("[x] Yes").
    box_half_height: float = 0.018
    box_right_gap: float = 0.004
    box_right_reach: float = 0.07
    box_left_gap: float = 0.002
    box_left_reach: float = 0.05
    # A yes/no row: its label line, give or take a hand.
    row_above: float = 0.015
    row_below: float = 0.03
    # The signature band: the page between these side margins, from just below its label.
    signature_margin: float = 0.06
    signature_top: float = 0.004
    signature_bottom: float = 0.04
    # A review crop: past the answer box sideways (a hand that runs on), above it (the printed
    # label, so the model knows the question) and below it (descenders, a sloping hand).
    review_crop_sides: float = 0.02
    review_crop_above: float = 0.035
    review_crop_below: float = 0.015
    # The cross-check's second read: a little sideways, and a share of the line height up and
    # down, past the ink the first read found.
    reread_pad_x: float = 0.006
    reread_pad_y_lines: float = 0.25


DEFAULTS = Defaults()  # the geometry a template that sets none has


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


@lru_cache(maxsize=16)
def parse_template(text: str) -> FormTemplate:
    """A template from its YAML text; parsed once per version of the file, so a running server
    picks up an edited template on its next run. Finding a template by name, and checking its
    rule names, is ``forms.load_template``."""
    return FormTemplate.model_validate(yaml.safe_load(text))
