"""An eval run's results: as they are made (:class:`CaseResult`, :class:`SuiteResult`) and as
they are saved (``eval_results.json``, :class:`EvalResults`), with where they come from
(:class:`Provenance`: when, from which commit and version, with which settings and dataset).

The saved file is typed and versioned. :func:`load_results` is the one way to read it: it
upgrades an older version through :data:`MIGRATIONS`, one version at a time, and refuses a file
that is not a run's results with a :class:`ConfigError`. A file that names no
``schema_version`` is version 1, the layout every run kept in the repository has. The server
answers from the model (:func:`served`), so what the web app gets is what the model says.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, ValidationError

from agentic_extractor.errors import ConfigError, MissingFile
from agentic_extractor.evaluation.compare import CaseScore
from agentic_extractor.evaluation.repeats import repeat_summary
from agentic_extractor.evaluation.suite import Case, Suite, Thresholds

RESULTS_VERSION = 2

PROVENANCE_KEYS = ("created_at", "git_sha", "package_version", "settings_sha", "suite_sha")


def _v1_to_v2(data: dict[str, Any]) -> dict[str, Any]:
    """Version 2 adds where a run comes from; a version 1 file does not say (each null)."""
    return {**data, **dict.fromkeys(PROVENANCE_KEYS)}


# Each takes a results file of one version (its key) to the next.
MIGRATIONS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {1: _v1_to_v2}


class _Saved(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Spread(_Saved):
    mean: float
    min: float
    max: float


class RepeatSummary(_Saved):
    """What a case's repeats add up to (see :func:`repeats.repeat_summary`)."""

    f1: Spread | None
    critical_accuracy: Spread | None
    silent_errors: Spread | None
    silent_critical_errors: Spread | None
    not_flagged: Spread | None
    usd: Spread | None
    elapsed_s: Spread | None
    all_critical_right: int
    passed: int
    identical: bool


class RepeatRecord(_Saved):
    """One repeat's own figures and verdict."""

    repeat: int
    passed: bool
    failures: list[str]
    regressions: list[str]
    metrics: dict[str, Any]
    review_quality: dict[str, Any]
    cost: dict[str, Any]
    elapsed_s: float
    outputs: dict[str, str]  # its files, under the run folder ("output", "report")


class FieldRecord(_Saved):
    path: str
    expected: Any
    predicted: Any
    status: str
    similarity: float
    critical: bool


class SavedCase(_Saved):
    """A case as the run shows it (its worst repeat), with every repeat's record."""

    id: str
    input: str
    strategy: str
    passed: bool
    gate: str | None
    thresholds: dict[str, Any] | None
    failures: list[str]
    regressions: list[str]
    metrics: dict[str, Any]
    schema_valid: bool
    schema_errors: list[str]
    issue_counts: dict[str, int]
    elapsed_s: float
    vlm_usage: dict[str, Any]  # by agent: shapes.ModelUsage
    ops: dict[str, Any]  # shapes.RunMetrics; empty if the extraction failed
    review_quality: dict[str, Any]  # shapes.ReviewQuality
    trace: dict[str, Any]  # shapes.TraceRef
    fields: list[FieldRecord]
    repeats: int
    shown_repeat: int
    per_repeat: list[RepeatRecord]
    summary: RepeatSummary


class EvalResults(_Saved):
    """``eval_results.json``."""

    schema_version: int = RESULTS_VERSION
    # Where the run comes from (:class:`Provenance`); null in a file saved before version 2.
    created_at: str | None = None  # when it was made, UTC, ISO 8601
    git_sha: str | None = None  # the commit of the code that made it ("+dirty": with changes)
    package_version: str | None = None
    settings_sha: str | None = None  # of the effective settings, as the run used them
    suite_sha: str | None = None  # of the suite file and every golden file it names
    dataset_name: str
    strategy: str
    config: dict[str, Any]
    passed: bool
    gated: bool
    cases: list[SavedCase]


def results_from(data: Any, where: str = "the results") -> EvalResults:
    """``data`` (a results file's JSON) as the current version; :class:`ConfigError` if it is
    not a run's results, or of a version newer than this code reads."""
    if not isinstance(data, dict):
        raise ConfigError(f"{where} is not an eval's results (not a JSON object)")
    version = data.get("schema_version", 1)
    if not isinstance(version, int) or not 1 <= version <= RESULTS_VERSION:
        raise ConfigError(f"{where} is of results version {version!r}; this code reads 1 to "
                          f"{RESULTS_VERSION}")  # fmt: skip
    while version < RESULTS_VERSION:
        data = MIGRATIONS[version](data)
        version += 1
    try:
        return EvalResults.model_validate({**data, "schema_version": RESULTS_VERSION})
    except ValidationError as exc:
        raise ConfigError(
            f"{where} is not an eval's results ({exc.error_count()} problem(s), the first: "
            f"{exc.errors()[0]['loc']}: {exc.errors()[0]['msg']})"
        ) from exc


def load_results(path: str | Path) -> EvalResults:
    """A results file, read and upgraded to the current version (:func:`results_from`)."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ConfigError(f"{path} cannot be read: {exc}") from exc
    return results_from(data, str(path))


def served(results: EvalResults) -> dict[str, Any]:
    """The results as the API answers them: as saved, without the file's version."""
    out: dict[str, Any] = results.model_dump(mode="json", exclude={"schema_version"})
    return out


def load_baseline(path: str | Path | None) -> dict[str, dict[str, str]]:
    """``{case_id: {path: status}}`` from a previous run's results.

    No path: no regression check. A path that does not exist is a mistake (a renamed baseline
    would otherwise switch CI's check off without a word): :class:`MissingFile`.
    """
    if not path:
        return {}
    if not Path(path).is_file():
        raise MissingFile(f"baseline {path} does not exist")
    try:
        results = load_results(path)
    except ConfigError as exc:
        raise ConfigError(f"baseline {path} is not an eval's results ({exc})") from exc
    return {c.id: {f.path: f.status for f in c.fields} for c in results.cases}


@dataclass(slots=True)
class CaseResult:
    case: Case
    strategy: str
    score: CaseScore
    schema_errors: list[str]
    elapsed_s: float
    issue_counts: dict[str, int]
    output: dict[str, Any]
    failures: list[str] = field(default_factory=list)
    regressions: list[str] = field(default_factory=list)
    vlm_usage: Mapping[str, Any] = field(default_factory=dict)  # by agent: shapes.ModelUsage
    ops: Mapping[str, Any] = field(default_factory=dict)  # shapes.RunMetrics; empty if it failed
    review_quality: Mapping[str, Any] = field(default_factory=dict)  # shapes.ReviewQuality
    trace: Mapping[str, Any] = field(default_factory=dict)  # shapes.TraceRef
    gate: str | None = None  # the gate the case was held to; None: it has none for this run
    thresholds: Thresholds | None = None  # that gate's limits, as the run was judged by them
    # Every repeat of the case, in order, when it ran more than once (one_of_repeats); this
    # result is then the one shown (the worst by F1) and its failures are every repeat's.
    repeat_results: list[CaseResult] = field(default_factory=list)
    shown_repeat: int = 1  # which repeat (1-based) the fields and metrics above are
    outputs: dict[str, str] = field(default_factory=dict)  # its files, under the run folder

    @property
    def passed(self) -> bool:
        """Held to a gate, and met it, with no field regressed."""
        return self.gate is not None and not self.failures and not self.regressions

    def saved(self) -> SavedCase:
        """The case as the results file keeps it. One run is one repeat, so ``repeats``,
        ``shown_repeat``, ``per_repeat`` and ``summary`` are always there."""
        runs = self.repeat_results or [self]
        return SavedCase(
            id=self.case.id,
            input=self.case.input.name,
            strategy=self.strategy,
            passed=self.passed,
            gate=self.gate,
            thresholds=self.thresholds.model_dump() if self.thresholds else None,
            failures=self.failures,
            regressions=self.regressions,
            metrics=self.score.metrics(),
            schema_valid=not self.schema_errors,
            schema_errors=self.schema_errors,
            issue_counts=self.issue_counts,
            elapsed_s=round(self.elapsed_s, 2),
            vlm_usage=dict(self.vlm_usage),
            ops=dict(self.ops),
            review_quality=dict(self.review_quality),
            trace=dict(self.trace),
            fields=[FieldRecord.model_validate(f.to_dict()) for f in self.score.fields],
            repeats=len(runs),
            shown_repeat=self.shown_repeat,
            per_repeat=[r.repeat_record(i) for i, r in enumerate(runs, 1)],
            summary=RepeatSummary.model_validate(repeat_summary(runs)),
        )

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = self.saved().model_dump(mode="json")
        return out

    def repeat_record(self, number: int) -> RepeatRecord:
        """One repeat's own figures and verdict, as ``per_repeat`` lists them."""
        return RepeatRecord(
            repeat=number,
            passed=self.passed,
            failures=self.failures,
            regressions=self.regressions,
            metrics=self.score.metrics(),
            review_quality=dict(self.review_quality),
            cost=dict((self.ops or {}).get("cost") or {}),
            elapsed_s=round(self.elapsed_s, 2),
            outputs=self.outputs,
        )


@dataclass(frozen=True, slots=True)
class Provenance:
    created_at: str | None = None
    git_sha: str | None = None
    package_version: str | None = None
    settings_sha: str | None = None
    suite_sha: str | None = None

    @classmethod
    def of_run(cls, settings_json: str, suite: Suite) -> Provenance:
        """This run's: now, the checkout's commit, the package's version, and the digests of
        the settings and of the dataset it was scored against."""
        from agentic_extractor._version import __version__

        return cls(
            created_at=datetime.now(UTC).isoformat(timespec="seconds"),
            git_sha=git_sha(Path(__file__).resolve().parent),
            package_version=__version__,
            settings_sha=hashlib.sha256(settings_json.encode()).hexdigest(),
            suite_sha=suite_sha(suite),
        )

    @classmethod
    def of(cls, results: EvalResults) -> Provenance:
        return cls(**{k: getattr(results, k) for k in PROVENANCE_KEYS})


def git_sha(folder: Path) -> str | None:
    """The commit the code in ``folder`` is checked out at, ``+dirty`` when it has changes;
    None outside a git checkout (an installed package) or without git."""
    git = shutil.which("git")
    if git is None:
        return None

    def ask(*args: str) -> str:
        done = subprocess.run(  # noqa: S603 - git itself, fixed arguments, no shell
            [git, *args], cwd=folder, capture_output=True, text=True, timeout=5, check=True
        )
        return done.stdout.strip()

    try:
        sha = ask("rev-parse", "HEAD")
        dirty = ask("status", "--porcelain", "--untracked-files=no")
    except (OSError, subprocess.SubprocessError):
        return None
    return f"{sha}+dirty" if dirty else sha or None


def suite_sha(suite: Suite) -> str | None:
    """A digest of the suite file and of each golden file its cases name (in case order);
    None for a suite not loaded from a file, or one whose files cannot be read."""
    if suite.source is None:
        return None
    digest = hashlib.sha256()
    try:
        digest.update(suite.source.read_bytes())
        for case in suite.cases:
            digest.update(case.id.encode() + b"\0" + case.golden.read_bytes())
    except OSError:
        return None
    return digest.hexdigest()


@dataclass(slots=True)
class SuiteResult:
    suite: Suite
    strategy: str
    cases: list[CaseResult]
    config: dict[str, Any] = field(default_factory=dict)
    provenance: Provenance = field(default_factory=Provenance)

    @property
    def passed(self) -> bool:
        """Every case was held to a gate and met it (an ungated case is not a pass)."""
        return all(c.passed for c in self.cases)

    @property
    def gated(self) -> bool:
        """Whether every case was held to a gate (False: a verdict of NOT GATED)."""
        return all(c.gate is not None for c in self.cases)

    def results(self) -> EvalResults:
        """What the run's ``eval_results.json`` holds."""
        return EvalResults(
            created_at=self.provenance.created_at,
            git_sha=self.provenance.git_sha,
            package_version=self.provenance.package_version,
            settings_sha=self.provenance.settings_sha,
            suite_sha=self.provenance.suite_sha,
            dataset_name=self.suite.name,
            strategy=self.strategy,
            config=self.config,
            passed=self.passed,
            gated=self.gated,
            cases=[c.saved() for c in self.cases],
        )

    def to_dict(self) -> dict[str, Any]:
        """The results as the API answers them (:func:`served`)."""
        return served(self.results())
