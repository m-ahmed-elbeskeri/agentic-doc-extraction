"""A dataset (suite file, ``evals/*.yaml``): its cases, their golden files and gates.
Editing one from the web app is :mod:`agentic_extractor.evaluation.suite_edit`."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from agentic_extractor.forms import FormContract
from agentic_extractor.loading import ConfigError, read_yaml, validation_summary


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

    @model_validator(mode="after")
    def _unique_ids(self) -> Suite:
        ids = [c.id for c in self.cases]
        if repeated := sorted({i for i in ids if ids.count(i) > 1}):
            raise ValueError(f"case ids appear more than once: {', '.join(repeated)}")
        return self

    @classmethod
    def load(cls, path: str | Path) -> Suite:
        """A dataset (suite) file; :class:`ConfigError` naming it if it does not load."""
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
        return suite

    def critical_for(self, form: FormContract) -> list[str]:
        """The critical-field patterns this dataset is scored with: its own, else its form's."""
        return list(form.critical_fields) if self.critical_fields is None else self.critical_fields

    @classmethod
    def cached(cls, path: str | Path) -> Suite:
        """:meth:`load`, parsed once per version of the file (its modification time and size):
        the server lists every dataset on many requests. The suite is shared: read it, do not
        change it."""
        path = Path(path)
        stat = path.stat()
        return _cached_suite(str(path.resolve()), stat.st_mtime_ns, stat.st_size)


@lru_cache(maxsize=64)
def _cached_suite(path: str, mtime_ns: int, size: int) -> Suite:
    return Suite.load(path)
