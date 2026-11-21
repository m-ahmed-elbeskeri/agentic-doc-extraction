from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
import yaml

from agentic_extractor.cli import main

ROOT = Path(__file__).resolve().parents[2]


def offline(tmp_path: Path) -> list[str]:
    return ["--set", "pipeline.strategy=rules", "--set", f"ocr.cache_dir={tmp_path / 'ocr'}"]


def test_extract_writes_output_and_report(
    tmp_path: Path, small_pdf: Path, small_golden: Any
) -> None:
    out, report = tmp_path / "out.json", tmp_path / "report.json"
    code = main(["extract", str(small_pdf), "-o", str(out), "-r", str(report), *offline(tmp_path)])
    assert code == 0
    assert json.loads(out.read_text("utf-8")) == small_golden
    assert json.loads(report.read_text("utf-8"))["summary"]["fields_extracted"] == 19


def test_validate_command(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    good = ROOT / "evals" / "golden" / "DataExtraction.golden.json"
    assert main(["validate", str(good)]) == 0
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"donor_details": {"deceased": "no"}}), encoding="utf-8")
    assert main(["validate", str(bad)]) == 1
    assert "is not of type 'boolean'" in capsys.readouterr().out


def test_config_command_prints_effective_yaml(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["config", "--set", "vlm.model=claude-sonnet-5-5", "-s", "hybrid"]) == 0
    printed = yaml.safe_load(capsys.readouterr().out)
    assert printed["vlm"]["model"] == "claude-sonnet-5-5"
    assert printed["pipeline"]["strategy"] == "hybrid"


def test_eval_command_on_digital_case(tmp_path: Path) -> None:
    out_dir = tmp_path / "eval"
    baseline = tmp_path / "baseline.json"
    args = [
        "eval",
        "--case",
        "small-digital-form",
        "--out-dir",
        str(out_dir),
        "--suite",
        str(ROOT / "evals" / "suite.yaml"),
        *offline(tmp_path),
    ]
    assert main([*args, "--update-baseline", str(baseline)]) == 0
    results = json.loads((out_dir / "eval_results.json").read_text("utf-8"))
    assert results["passed"] and results["cases"][0]["metrics"]["f1"] == 1.0
    assert (out_dir / "eval_report.md").read_text("utf-8").startswith("## Extraction eval")
    assert (out_dir / "outputs" / "small-digital-form.output.json").exists()
    assert main([*args, "--baseline", str(baseline)]) == 0  # no regressions vs itself
