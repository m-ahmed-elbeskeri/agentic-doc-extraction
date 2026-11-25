"""A dataset (suite file, ``evals/*.yaml``): its cases, their golden files and gates.
Editing one from the web app is :mod:`agentic_extractor.evaluation.suite_edit`."""

from __future__ import annotations

from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, ValidationError, model_validator

from agentic_extractor.errors import ConfigError
from agentic_extractor.files import FileVersion, file_version
from agentic_extractor.forms import FormContract
from agentic_extractor.loading import read_yaml, validation_summary


class Thresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")
    min_f1: float = 0.0
    min_critical_accuracy: float = 0.0
    require_schema_valid: bool = True
    # Wrong values nobody is asked to check: the figure to keep at zero. None: not gated.
    max_silent_errors: int | None = None
    # Of those, in the critical fields (identity, bank, consent): none is the bar where set.
    max_silent_critical: int | None = None
    # The least share of fields left unflagged: flagging everything would meet every other bar
    # (no silent errors), so a gate also asks that a person not be sent the whole form.
    min_not_flagged: float | None = None


class Case(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    description: str = ""
    input: Path
    golden: Path
    tags: list[str] = Field(default_factory=list)
    thresholds: dict[str, Thresholds] = Field(default_factory=dict)

    def gate_for(self, profile_gate: str | None, strategy: str) -> tuple[str, Thresholds] | None:
        """The gate this case holds a run to, with its name: the profile's own gate when the
        profile names one (``profile.gate``), else the strategy's; None if the case has none.

        A named profile gate never falls back to the strategy's: a typo, or a case without the
        profile's stricter gate, must not quietly hold the run to a weaker one.
        """
        key = profile_gate or strategy
        return (key, self.thresholds[key]) if key in self.thresholds else None


class Suite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    description: str = ""
    # The form its cases are: a registered template id, or a template YAML path relative to
    # the suite file. None: the default profile's form.
    template: str | None = None
    # None: the form's own (FormContract.critical_fields); see critical_for().
    critical_fields: list[str] | None = None
    cases: list[Case]
    _source: Path | None = PrivateAttr(default=None)  # the file it was loaded from

    @property
    def source(self) -> Path | None:
        """The suite file it was loaded from (None: made in code)."""
        return self._source

    @model_validator(mode="after")
    def _unique_ids(self) -> Suite:
        ids = [c.id for c in self.cases]
        if repeated := sorted({i for i in ids if ids.count(i) > 1}):
            raise ValueError(f"case ids appear more than once: {', '.join(repeated)}")
        return self

    @classmethod
    def load(cls, path: str | Path, *, check_files: bool = False) -> Suite:
        """A dataset (suite) file; :class:`ConfigError` naming it if it does not load, or, with
        ``check_files``, if a case's PDF or golden file is missing (:meth:`check_files`). The
        web app lists and edits a dataset whose files are missing; an eval refuses it."""
        path = Path(path)
        try:
            suite = cls.model_validate(read_yaml(path, "dataset"))
        except ValidationError as exc:
            raise ConfigError(f"dataset {path}: {validation_summary(exc, 'the dataset')}") from exc
        base = path.parent
        if suite.template and suite.template.endswith((".yaml", ".yml")):
            suite.template = str((base / suite.template).resolve())
        for case in suite.cases:
            case.input = (base / case.input).resolve()
            case.golden = (base / case.golden).resolve()
        suite._source = path.resolve()
        if check_files:
            suite.check_files()
        return suite

    def check_files(self, case_ids: Iterable[str] | None = None) -> None:
        """:class:`ConfigError` naming the case and the file if a case's PDF or golden file is
        not there (only ``case_ids``, when given): a typo is caught before any extraction runs,
        not after one as a puzzling failure."""
        chosen = set(case_ids) if case_ids is not None else None
        for case in self.cases:
            if chosen is not None and case.id not in chosen:
                continue
            for what, path in (("input", case.input), ("golden", case.golden)):
                if not path.is_file():
                    raise ConfigError(
                        f"dataset {self.name!r}, case {case.id!r}: {what} {path} does not exist"
                    )

    def critical_for(self, form: FormContract) -> list[str]:
        """The critical-field patterns this dataset is scored with: its own, else its form's."""
        return list(form.critical_fields) if self.critical_fields is None else self.critical_fields

    @classmethod
    def cached(cls, path: str | Path) -> Suite:
        """:meth:`load`, parsed once per version of the file (its modification time and size):
        the server lists every dataset on many requests. The suite is shared: read it, do not
        change it."""
        return _cached_suite(file_version(Path(path)))


@lru_cache(maxsize=64)
def _cached_suite(version: FileVersion) -> Suite:
    return Suite.load(version[0])
