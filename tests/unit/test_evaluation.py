from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor.evaluation import Status, Suite, compare_documents, to_markdown
from agentic_extractor.evaluation.compare import canonical, glob_to_regex
from agentic_extractor.evaluation.runner import CaseResult, SuiteResult, _apply_gates, load_baseline

ROOT = Path(__file__).resolve().parents[2]


def test_identical_documents_score_perfectly(full_golden: dict[str, Any]) -> None:
    score = compare_documents(full_golden, full_golden, ["*.surname"])
    assert score.f1 == score.precision == score.recall == score.critical_accuracy == 1.0


def test_statuses_and_metrics() -> None:
    expected = {"a": {"x": "1", "y": "2", "z": None}}
    predicted = {"a": {"x": "1", "y": "3", "w": "4"}}
    score = compare_documents(expected, predicted)
    by_path = {f.path: f.status for f in score.fields}
    assert by_path == {"a.x": Status.CORRECT, "a.y": Status.WRONG, "a.w": Status.UNEXPECTED}
    # null in golden == absent: a.z is neither missing nor expected
    assert score.precision == pytest.approx(1 / 3)
    assert score.recall == pytest.approx(1 / 2)
    assert score.f1 == pytest.approx(0.4)


def test_missing_field_lowers_recall_only() -> None:
    score = compare_documents({"a": {"x": "1", "y": "2"}}, {"a": {"x": "1"}})
    assert score.precision == 1.0
    assert score.recall == 0.5


@pytest.mark.parametrize(
    ("path", "a", "b"),
    [
        ("donor_details.country_of_residence", "UK", "United Kingdom"),
        ("donor_details.surname", "DOE", "doe"),
        ("donor_details.permanent_residential_address", "123 Main Rd,", "123 main rd"),
        ("donor_details.national_insurance_number", "NI 32 45 67 A", "ni324567a"),
        ("nominated_bank_account.sort_code", "01-02-03", "010203"),
    ],
)
def test_canonical_tolerates_formatting(path: str, a: str, b: str) -> None:
    assert canonical(path, a) == canonical(path, b)


def test_canonical_is_strict_on_content() -> None:
    p = "donor_details.date_of_birth"
    assert canonical(p, "1980-01-01") != canonical(p, "1980-01-02")


def test_critical_glob() -> None:
    assert glob_to_regex("*.surname").match("donor_details.surname")
    assert not glob_to_regex("*.surname").match("trustee_details[0].surname")
    assert glob_to_regex("trustee_details[*].surname").match("trustee_details[12].surname")
    assert glob_to_regex("nominated_bank_account.*").match("nominated_bank_account.sort_code")


def test_suite_file_loads_and_resolves_paths() -> None:
    suite = Suite.load(ROOT / "evals" / "suite.yaml")
    assert {c.id for c in suite.cases} >= {"full-scanned-form", "small-digital-form"}
    for case in suite.cases:
        assert case.input.exists(), case.input
        assert case.golden.exists(), case.golden


def _result(expected: dict[str, Any], predicted: dict[str, Any], min_f1: float) -> CaseResult:
    suite = Suite.model_validate(
        {
            "name": "t",
            "cases": [
                {
                    "id": "c",
                    "input": "x.pdf",
                    "golden": "g.json",
                    "thresholds": {"rules": {"min_f1": min_f1}},
                }
            ],
        }
    )
    case = suite.cases[0]
    res = CaseResult(
        case,
        "rules",
        compare_documents(expected, predicted),
        [],
        0.1,
        {"error": 0, "warning": 0, "info": 0},
        predicted,
    )
    _apply_gates(res, case, "rules")
    return res


def test_gates_fail_below_threshold() -> None:
    assert _result({"a": {"x": "1"}}, {"a": {"x": "1"}}, 1.0).passed
    failing = _result({"a": {"x": "1", "y": "2"}}, {"a": {"x": "1"}}, 0.9)
    assert not failing.passed
    assert "min_f1" in failing.failures[0]


def test_markdown_report_and_baseline_roundtrip(tmp_path: Path) -> None:
    res = _result({"a": {"x": "1", "y": "2"}}, {"a": {"x": "1", "y": "9"}}, 0.0)
    suite_result = SuiteResult(Suite(name="t", cases=[res.case]), "rules", [res])
    md = to_markdown(suite_result)
    assert "| `a.y` | 2 | 9 | **wrong** |" in md
    dump = tmp_path / "r.json"
    dump.write_text(json.dumps(suite_result.to_dict()), encoding="utf-8")
    assert load_baseline(dump) == {"c": {"a.x": "correct", "a.y": "wrong"}}
