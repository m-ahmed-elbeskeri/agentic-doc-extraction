"""The saved results (eval_results.json): typed, versioned, and read in one place."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from agentic_extractor.errors import ConfigError
from agentic_extractor.evaluation.results import (
    MIGRATIONS,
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
    saved.pop("schema_version", None)
    assert json.loads(json.dumps(served(results))) == saved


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
    old = {**good, "schema_version": 1, "title": good["dataset_name"]}
    del old["dataset_name"]
    monkeypatch.setattr(module, "RESULTS_VERSION", 2)
    monkeypatch.setitem(
        MIGRATIONS, 1, lambda d: {**{k: v for k, v in d.items() if k != "title"},
                                  "dataset_name": d["title"]}
    )  # fmt: skip
    upgraded = module.results_from(old)
    assert upgraded.schema_version == 2 and upgraded.dataset_name == good["dataset_name"]
