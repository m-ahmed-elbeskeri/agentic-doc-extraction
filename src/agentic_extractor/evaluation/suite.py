"""Eval-suite definition (``evals/suite.yaml``)."""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field


class Thresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")
    min_f1: float = 0.0
    min_critical_accuracy: float = 0.0
    require_schema_valid: bool = True


class Case(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    description: str = ""
    input: Path
    golden: Path
    tags: list[str] = Field(default_factory=list)
    thresholds: dict[str, Thresholds] = Field(default_factory=dict)

    def thresholds_for(self, strategy: str) -> Thresholds:
        return self.thresholds.get(strategy, Thresholds())


class Suite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    description: str = ""
    critical_fields: list[str] = Field(default_factory=list)
    cases: list[Case]

    @classmethod
    def load(cls, path: str | Path) -> Suite:
        path = Path(path)
        suite = cls.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
        base = path.parent
        for case in suite.cases:
            case.input = (base / case.input).resolve()
            case.golden = (base / case.golden).resolve()
        return suite


def append_case(
    suite_path: Path, case_id: str, description: str, input_rel: str, golden_rel: str
) -> None:
    """Append a case to suite.yaml as text so the file's comments survive."""
    import json
    import re

    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,63}", case_id):
        raise ValueError("case id must be 2-64 chars of a-z, 0-9 and '-'")
    text = suite_path.read_text(encoding="utf-8")
    if re.search(rf"^\s*-\s*id:\s*{re.escape(case_id)}\s*$", text, re.MULTILINE):
        raise ValueError(f"case id {case_id!r} already exists in {suite_path.name}")
    gate = "{min_f1: %s, min_critical_accuracy: %s, require_schema_valid: true}"
    block = (
        f"\n  - id: {case_id}\n"
        f"    description: {json.dumps(description)}\n"
        f"    input: {input_rel}\n"
        f"    golden: {golden_rel}\n"
        f"    tags: [added-via-app]\n"
        f"    thresholds:\n"
        f"      rules:  {gate % (0.0, 0.0)}\n"
        f"      hybrid: {gate % (0.9, 0.9)}\n"
        f"      vlm:    {gate % (0.9, 0.9)}\n"
    )
    suite_path.write_text(text.rstrip("\n") + "\n" + block, encoding="utf-8")


# ---------------------------------------------------------------------------------------------
# Editing suite files from the web app. Edits change only the lines they must, so the comments
# that explain a suite (its scoring notes, why a gate is set where it is) survive.

_TOP_KEY = re.compile(r"^[A-Za-z_][\w-]*:", re.MULTILINE)


def _scalar(value: str) -> str:
    """A YAML scalar for any string: JSON's double-quoted form is valid YAML."""
    return json.dumps(value, ensure_ascii=False)


def _block_span(text: str, start: int, stop: re.Pattern[str]) -> tuple[int, int]:
    """From `start` to the next match of `stop`, leaving trailing comments and blank lines
    (which describe what follows) where they are."""
    nxt = stop.search(text, text.index("\n", start) + 1 if "\n" in text[start:] else len(text))
    end = nxt.start() if nxt else len(text)
    lines = text[start:end].split("\n")
    while len(lines) > 1 and (not lines[-1].strip() or lines[-1].lstrip().startswith("#")):
        lines.pop()
    return start, start + len("\n".join(lines))


def _set_top(text: str, key: str, rendered: str, before: str = "cases") -> str:
    m = re.search(rf"^{re.escape(key)}:", text, re.MULTILINE)
    if m:
        a, b = _block_span(text, m.start(), _TOP_KEY)
        return text[:a] + rendered + text[b:]
    anchor = re.search(rf"^{re.escape(before)}:", text, re.MULTILINE)
    at = anchor.start() if anchor else len(text)
    return text[:at] + rendered + "\n\n" + text[at:]


def _case_pattern(case_id: str) -> re.Pattern[str]:
    return re.compile(rf"^  - id:\s*['\"]?{re.escape(case_id)}['\"]?\s*$", re.MULTILINE)


_CASE_OR_TOP = re.compile(r"^(  - id:|[A-Za-z_][\w-]*:)", re.MULTILINE)


def _checked_write(path: Path, text: str) -> None:
    """Write only if the result still loads as a suite."""
    try:
        Suite.model_validate(yaml.safe_load(text))
    except Exception as exc:  # reported to the caller as a bad edit
        raise ValueError(f"the edited suite would not load: {exc}") from exc
    path.write_text(text, encoding="utf-8")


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
    text = path.read_text(encoding="utf-8")
    if name is not None:
        text = _set_top(text, "name", f"name: {_scalar(name)}", before="description")
    if description is not None:
        text = _set_top(text, "description", f"description: {_scalar(description)}")
    if critical_fields is not None:
        items = "".join(f"\n  - {_scalar(p)}" for p in critical_fields)
        text = _set_top(text, "critical_fields", f"critical_fields:{items or ' []'}")
    for case_id in remove:
        m = _case_pattern(case_id).search(text)
        if not m:
            raise ValueError(f"case {case_id!r} is not in {path.name}")
        a, b = _block_span(text, m.start(), _CASE_OR_TOP)
        text = text[:a] + text[b:].lstrip("\n")
    if add:
        text = re.sub(r"^cases:\s*\[\]\s*$", "cases:", text, flags=re.MULTILINE)
        if not re.search(r"^cases:", text, re.MULTILINE):
            text = text.rstrip("\n") + "\n\ncases:"
        for entry in add:
            if _case_pattern(str(entry["id"])).search(text):
                raise ValueError(f"case {entry['id']!r} is already in {path.name}")
            dumped = yaml.safe_dump([entry], sort_keys=False, default_flow_style=None, width=100)
            block = "\n".join("  " + line for line in dumped.rstrip("\n").split("\n"))
            text = text.rstrip("\n") + "\n\n" + block
    # An empty case list must still be a list.
    if not re.search(r"^  - id:", text, re.MULTILINE):
        text = re.sub(r"^cases:\s*$", "cases: []", text, flags=re.MULTILINE)
    _checked_write(path, text.rstrip("\n") + "\n")


def new_suite(
    path: Path, name: str, description: str, critical_fields: list[str], cases: list[dict[str, Any]]
) -> None:
    head = (
        f"# Dataset created in the web app. Paths are relative to this file.\n"
        f"#   agx eval --suite evals/{path.name} --strategy rules\n\n"
        f"name: {_scalar(name)}\n"
        f"description: {_scalar(description)}\n\n"
        f"critical_fields: []\n\n"
        f"cases: []\n"
    )
    if path.exists():
        raise ValueError(f"{path.name} already exists")
    _checked_write(path, head)
    try:
        edit_suite(path, critical_fields=critical_fields, add=cases)
    except Exception:
        path.unlink(missing_ok=True)
        raise
