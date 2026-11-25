"""scripts/check_output.py: the committed deliverables in output/ are what they claim to be."""

from __future__ import annotations

import importlib.util
import json
import shutil
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[2]


def _script() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check_output", ROOT / "scripts/check_output.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_recorded_live_output_passes_its_contract_and_matches_its_report() -> None:
    """The live API run's output (a recorded deliverable, never produced again here)."""
    assert _script().check_recorded("DataExtraction.live") == 0


def test_a_recorded_output_that_differs_from_its_report_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    module = _script()
    for suffix in (".json", ".report.json"):
        shutil.copy(ROOT / "output" / f"DataExtraction.live{suffix}", tmp_path / f"x{suffix}")
    document = json.loads((tmp_path / "x.json").read_text(encoding="utf-8"))
    document["donor_details"]["surname"] = "Changed"
    (tmp_path / "x.json").write_text(json.dumps(document), encoding="utf-8")
    monkeypatch.setattr(module, "OUTPUT", tmp_path)
    assert module.check_recorded("x") == 1
