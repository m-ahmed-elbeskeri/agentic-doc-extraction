"""Eval-suite definition (``evals/suite.yaml``)."""

from __future__ import annotations

import io
import re
import threading
from collections.abc import Sequence
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from ruamel.yaml import YAML
from ruamel.yaml.comments import CommentedMap, CommentedSeq

from agentic_extractor.files import write_text_atomic
from agentic_extractor.loading import ConfigError, read_yaml, validation_summary


class Thresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")
    min_f1: float = 0.0
    min_critical_accuracy: float = 0.0
    require_schema_valid: bool = True
    # Wrong values nobody is asked to check: the figure to keep at zero. None: not gated.
    max_silent_errors: int | None = None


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
    critical_fields: list[str] = Field(default_factory=list)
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


# ---------------------------------------------------------------------------------------------
# Editing suite files from the web app. A round-trip YAML parser keeps the comments that explain
# a suite (its scoring notes, why a gate is set where it is), its key order and its quoting. One
# lock per file serialises edits within the server process, and the write is atomic.

_locks: dict[Path, threading.Lock] = {}
_locks_guard = threading.Lock()


def _lock_for(path: Path) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(path.resolve(), threading.Lock())


def _yaml() -> YAML:
    rt = YAML()  # round-trip mode
    rt.preserve_quotes = True
    rt.width = 4096  # never re-wrap a long description
    rt.indent(mapping=2, sequence=4, offset=2)  # `cases:` then `  - id: ...`, as the suites are
    return rt


def _to_yaml(value: Any) -> Any:
    """A new entry as YAML nodes: leaf lists and mappings in flow style (`tags: [a, b]`)."""
    if isinstance(value, dict):
        node = CommentedMap((k, _to_yaml(v)) for k, v in value.items())
        if not any(isinstance(v, dict | list) for v in value.values()):
            node.fa.set_flow_style()
        return node
    if isinstance(value, list):
        seq = CommentedSeq(_to_yaml(v) for v in value)
        if not any(isinstance(v, dict | list) for v in value):
            seq.fa.set_flow_style()
        return seq
    return value


def _dump(data: Any) -> str:
    out = io.StringIO()
    _yaml().dump(data, out)
    lines: list[str] = []
    for line in out.getvalue().split("\n"):
        # A blank line between cases, as in the hand-written suites.
        if line.startswith("  - id:") and lines and lines[-1].strip() and lines[-1] != "cases:":
            lines.append("")
        lines.append(line)
    return "\n".join(lines)


def _checked_write(path: Path, text: str) -> None:
    """Write (atomically) only if the result still loads as a suite."""
    try:
        Suite.model_validate(yaml.safe_load(text))
    except Exception as exc:  # reported to the caller as a bad edit
        raise ValueError(f"the edited suite would not load: {exc}") from exc
    write_text_atomic(path, text)


def raw_cases(path: Path) -> list[dict[str, Any]]:
    """The case entries as written (paths relative to the suite file)."""
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return list(data.get("cases") or [])


def edit_suite(
    path: Path,
    *,
    name: str | None = None,
    description: str | None = None,
    critical_fields: list[str] | None = None,
    remove: Sequence[str] = (),
    add: Sequence[dict[str, Any]] = (),
) -> None:
    with _lock_for(path):
        data = _yaml().load(path.read_text(encoding="utf-8")) or CommentedMap()
        if name is not None:
            data["name"] = name
        if description is not None:
            data["description"] = description
        if critical_fields is not None:
            data["critical_fields"] = CommentedSeq(critical_fields)
        cases = data.get("cases")
        if cases is None:
            cases = data["cases"] = CommentedSeq()
        ids = [str(c.get("id")) for c in cases]
        for case_id in remove:
            if case_id not in ids:
                raise ValueError(f"case {case_id!r} is not in {path.name}")
            del cases[ids.index(case_id)]
            ids.remove(case_id)
        for entry in add:
            if str(entry.get("id")) in ids:
                raise ValueError(f"case {entry['id']!r} is already in {path.name}")
            cases.append(_to_yaml(entry))
            ids.append(str(entry.get("id")))
        _checked_write(path, _dump(data))


def new_suite(
    path: Path, name: str, description: str, critical_fields: list[str], cases: list[dict[str, Any]]
) -> None:
    head = (
        "# Dataset created in the web app. Paths are relative to this file.\n"
        f"#   agx eval --suite evals/{path.name} --strategy rules\n\n"
        'name: ""\ndescription: ""\n\ncritical_fields: []\n\ncases: []\n'
    )
    if path.exists():
        raise ValueError(f"{path.name} already exists")
    _checked_write(path, head)
    try:
        edit_suite(
            path, name=name, description=description, critical_fields=critical_fields, add=cases
        )
    except Exception:
        path.unlink(missing_ok=True)
        raise


_CASE_ID = re.compile(r"[a-z0-9][a-z0-9-]{1,63}")


def validate_case_id(case_id: str) -> None:
    """Raise ValueError unless ``case_id`` can name a case (and its golden file)."""
    if not _CASE_ID.fullmatch(case_id):
        raise ValueError("case id must be 2-64 chars of a-z, 0-9 and '-'")


def append_case(
    suite_path: Path, case_id: str, description: str, input_rel: str, golden_rel: str
) -> None:
    """Add one case (paths relative to the suite file), with no gates: a run over the suite
    reports it NOT GATED, and fails, until someone measures the case and sets its thresholds.
    A gate made up for a case nobody has checked would only let it pass unexamined."""
    validate_case_id(case_id)
    entry = {
        "id": case_id,
        "description": description,
        "input": input_rel,
        "golden": golden_rel,
        "tags": ["added-via-app"],
    }
    edit_suite(suite_path, add=[entry])
