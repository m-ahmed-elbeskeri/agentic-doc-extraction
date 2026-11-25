"""The saved results (eval_results.json): typed, versioned, and read in one place."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor.errors import ConfigError
from agentic_extractor.evaluation.results import (
    MIGRATIONS,
    PROVENANCE_KEYS,
    RESULTS_VERSION,
    load_results,
    results_from,
    served,
)

ROOT = Path(__file__).resolve().parents[2]
KEPT = sorted(
    [*ROOT.glob("evals/reports/*/eval_results.json"), *ROOT.glob("evals/baselines/*.json")]
)


@pytest.mark.parametrize("path", KEPT, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_every_kept_run_reads_as_the_current_version_and_is_served_as_saved(path: Path) -> None:
    """The runs in the repository need no fallback: each is the typed layout, and the API
    answers with what the file holds (its version left out)."""
    results = load_results(path)
    assert results.schema_version == RESULTS_VERSION
    saved = json.loads(path.read_text(encoding="utf-8"))
    version = saved.pop("schema_version", 1)
    answer = json.loads(json.dumps(served(results)))
    if version == 1:  # saved before runs said where they come from: the migration says null
        assert all(answer.pop(key) is None for key in PROVENANCE_KEYS)
    assert answer == saved


def test_a_file_of_a_newer_version_or_another_shape_is_refused_by_name(tmp_path: Path) -> None:
    good = json.loads(KEPT[0].read_text(encoding="utf-8"))
    with pytest.raises(ConfigError, match="results version 99"):
        results_from({**good, "schema_version": 99}, "newer.json")
    with pytest.raises(ConfigError, match="not an eval's results"):
        results_from({**good, "cases": [{"id": "only an id"}]}, "partial.json")
    broken = tmp_path / "broken.json"
    broken.write_text("{half", encoding="utf-8")
    with pytest.raises(ConfigError, match="cannot be read"):
        load_results(broken)


def test_an_older_version_is_upgraded_through_its_migration(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """How a change of layout is meant to go: bump the version, add a migration from the old."""
    from agentic_extractor.evaluation import results as module

    good = json.loads(KEPT[0].read_text(encoding="utf-8"))
    current = module.RESULTS_VERSION
    old = {**good, "schema_version": current, "title": good["dataset_name"]}
    del old["dataset_name"]
    monkeypatch.setattr(module, "RESULTS_VERSION", current + 1)
    monkeypatch.setitem(
        MIGRATIONS, current, lambda d: {**{k: v for k, v in d.items() if k != "title"},
                                        "dataset_name": d["title"]}
    )  # fmt: skip
    upgraded = module.results_from(old)
    assert upgraded.schema_version == current + 1
    assert upgraded.dataset_name == good["dataset_name"]


def test_a_version_1_file_reads_with_no_provenance() -> None:
    v1 = json.loads(KEPT[0].read_text(encoding="utf-8"))
    v1.pop("schema_version", None)
    results = results_from(v1)
    assert results.schema_version == RESULTS_VERSION == 2
    assert all(getattr(results, key) is None for key in PROVENANCE_KEYS)


def test_a_run_says_when_from_which_code_and_with_which_settings_and_dataset_it_was_made(
    settings: Any,
) -> None:
    from datetime import datetime

    from agentic_extractor import __version__
    from agentic_extractor.evaluation import Suite, run_suite

    suite = Suite.load(ROOT / "evals" / "smoke.yaml")
    first = run_suite(suite, settings).results()
    made = datetime.fromisoformat(first.created_at or "")
    assert made.tzinfo is not None and made.utcoffset().total_seconds() == 0  # type: ignore[union-attr]
    assert first.package_version == __version__
    assert first.git_sha is None or len(first.git_sha.removesuffix("+dirty")) == 40
    assert len(first.settings_sha or "") == 64 and len(first.suite_sha or "") == 64
    other = settings.model_copy(deep=True)
    other.pipeline.review_confidence_threshold = 0.5
    second = run_suite(suite, other).results()
    assert second.settings_sha != first.settings_sha and second.suite_sha == first.suite_sha
