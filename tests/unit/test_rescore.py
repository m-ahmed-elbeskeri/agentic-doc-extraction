"""scripts/rescore_run.py: a kept run scored again from its saved outputs, nothing re-run."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import ModuleType

from agentic_extractor.config import Settings
from agentic_extractor.evaluation import Suite, run_suite, write_reports

ROOT = Path(__file__).resolve().parents[2]


def _script() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "rescore_run", ROOT / "scripts" / "rescore_run.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_a_run_rescored_with_the_same_scoring_says_the_same(
    settings: Settings, tmp_path: Path
) -> None:
    suite = Suite.load(ROOT / "evals" / "suite.yaml")
    result = run_suite(
        suite,
        settings,
        case_ids=["small-digital-form"],
        repeats=2,
        outputs_dir=tmp_path / "outputs",
    )
    write_reports(result, tmp_path)
    before = json.loads((tmp_path / "eval_results.json").read_text(encoding="utf-8"))
    _script().rescore(tmp_path, ROOT / "evals" / "suite.yaml")
    after = json.loads((tmp_path / "eval_results.json").read_text(encoding="utf-8"))
    for old, new in zip(before["cases"], after["cases"], strict=True):
        assert new["metrics"] == old["metrics"] and new["summary"]["f1"] == old["summary"]["f1"]
        assert new["per_repeat"][1]["outputs"] == old["per_repeat"][1]["outputs"]
    assert after["passed"] == before["passed"] and after["config"] == before["config"]


def test_a_rescored_run_counts_a_made_up_critical_value_as_wrong(
    settings: Settings, tmp_path: Path
) -> None:
    """What the script is for: a scoring change applied to a kept run without running it."""
    suite = Suite.load(ROOT / "evals" / "suite.yaml")
    result = run_suite(
        suite, settings, case_ids=["small-digital-form"], outputs_dir=tmp_path / "outputs"
    )
    write_reports(result, tmp_path)
    output = tmp_path / "outputs" / "small-digital-form.output.json"
    document = json.loads(output.read_text(encoding="utf-8"))
    document.setdefault("nominated_bank_account", {})["sort_code"] = "12-34-56"  # made up
    output.write_text(json.dumps(document), encoding="utf-8")
    _script().rescore(tmp_path, ROOT / "evals" / "suite.yaml")
    [case] = json.loads((tmp_path / "eval_results.json").read_text(encoding="utf-8"))["cases"]
    assert case["metrics"]["critical_accuracy"] < 1.0 and not case["passed"]
