from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor.config import RunStrategy, Settings
from agentic_extractor.core.field_paths import glob_to_regex
from agentic_extractor.core.records import Kind
from agentic_extractor.evaluation import (
    Status,
    Suite,
    UnknownCases,
    compare_documents,
    field_kinds,
    run_suite,
    to_markdown,
    write_reports,
)
from agentic_extractor.evaluation.compare import canonical, review_quality
from agentic_extractor.evaluation.gates import apply_gates
from agentic_extractor.evaluation.results import CaseResult, SuiteResult, load_baseline
from agentic_extractor.forms import load_template
from agentic_extractor.pipeline import ExtractionPipeline, ExtractionResult

ROOT = Path(__file__).resolve().parents[2]
KINDS = field_kinds(load_template("aj_bell_bare_trust"))


def test_identical_documents_score_perfectly(full_golden: dict[str, Any]) -> None:
    score = compare_documents(full_golden, full_golden, ["*.surname"], kinds=KINDS)
    assert score.f1 == score.precision == score.recall == score.critical_accuracy == 1.0


def test_statuses_and_metrics() -> None:
    expected = {"a": {"x": "1", "y": "2", "z": None}}
    predicted = {"a": {"x": "1", "y": "3", "w": "4"}}
    score = compare_documents(expected, predicted, kinds={})
    by_path = {f.path: f.status for f in score.fields}
    assert by_path == {"a.x": Status.CORRECT, "a.y": Status.WRONG, "a.w": Status.UNEXPECTED}
    # null in golden == absent: a.z is neither missing nor expected
    assert score.precision == pytest.approx(1 / 3)
    assert score.recall == pytest.approx(1 / 2)
    assert score.f1 == pytest.approx(0.4)


def test_records_read_in_another_order_are_scored_as_the_people_they_are(
    full_golden: dict[str, Any],
) -> None:
    first = full_golden["trustee_details"][0]
    second = {**first, "surname": "Okafor", "forenames": "Ada", "date_of_birth": "1971-05-02"}
    golden = {**full_golden, "trustee_details": [first, second]}
    trustees = golden["trustee_details"]
    swapped = {**golden, "trustee_details": [second, first]}
    score = compare_documents(golden, swapped, ["*.surname"], kinds=KINDS)
    assert score.f1 == score.critical_accuracy == 1.0
    assert score.moved == {
        "trustee_details[1]": "trustee_details[0]",
        "trustee_details[0]": "trustee_details[1]",
    }
    # A flag on the output's second trustee is a flag on the golden first one.
    wrong = [{**trustees[1], "surname": "Wrong"}, trustees[0]]
    score = compare_documents({"t": trustees[:2]}, {"t": wrong}, ["*.surname"], kinds={})
    [miss] = [f for f in score.fields if f.status != Status.CORRECT]
    assert miss.path == "t[1].surname"
    flagged = score.as_scored(["t[0].surname"])
    assert flagged == ["t[1].surname"]
    assert review_quality(score.fields, flagged)["silent_errors"] == 0


def test_records_in_the_golden_order_are_never_moved() -> None:
    golden = {"t": [{"a": "1", "b": "2"}, {"a": "3", "b": "4"}]}
    # By position the first output record has one value of each golden record's: a tie, so
    # nothing moves (moving would gain nothing).
    output = {"t": [{"a": "1", "b": "4"}, {"a": "3", "b": "2"}]}
    score = compare_documents(golden, output, kinds={})
    assert score.moved == {} and score.correct == 2
    # Fewer or more records than the golden file's: each still finds its own, the rest follow.
    score = compare_documents(golden, {"t": [{"a": "3", "b": "4"}]}, kinds={})
    assert (
        score.moved == {"t[0]": "t[1]"} and score.correct == 2 and score.metrics()["missing"] == 2
    )
    extra = {"t": [{"a": "9"}, {"a": "3", "b": "4"}, {"a": "1", "b": "2"}]}
    score = compare_documents(golden, extra, kinds={})
    assert score.correct == 4 and score.metrics()["unexpected"] == 1
    # Nothing in the golden file: the output's records are all unexpected, none lost.
    score = compare_documents({"t": []}, {"t": [{"a": "1"}, {"a": "2"}]}, kinds={})
    assert score.metrics()["unexpected"] == 2


def test_missing_field_lowers_recall_only() -> None:
    score = compare_documents({"a": {"x": "1", "y": "2"}}, {"a": {"x": "1"}}, kinds={})
    assert score.precision == 1.0
    assert score.recall == 0.5


@pytest.mark.parametrize(
    ("kind", "a", "b"),
    [
        ("country", "UK", "United Kingdom"),
        ("country", "Scotland", "united kingdom"),  # the normaliser's aliases
        ("name", "DOE", "doe"),
        ("address", "123 Main Rd,", "123 main rd"),
        ("nino", "NI 32 45 67 A", "ni324567a"),
        ("sort_code", "01-02-03", "010203"),
        ("email", "Jane@Example.com", "jane@example.com"),
    ],
)
def test_canonical_tolerates_formatting(kind: Kind, a: str, b: str) -> None:
    assert canonical(kind, a) == canonical(kind, b)


def test_canonical_is_strict_on_content() -> None:
    assert canonical("date", "1980-01-01") != canonical("date", "1980-01-02")
    assert canonical("text", "01-02-03") != canonical("text", "010203")  # only identifiers


def test_fields_are_compared_by_their_kind_in_the_template() -> None:
    assert KINDS["nominated_bank_account.sort_code"] == "sort_code"
    assert KINDS["trustee_details[1].not_born_in_uk.nationality"] == "country"
    golden = {"nominated_bank_account": {"sort_code": "01-02-03"}}
    read = {"nominated_bank_account": {"sort_code": "010203"}}
    assert compare_documents(golden, read, kinds=KINDS).f1 == 1.0
    assert compare_documents(golden, read, kinds={}).f1 == 0.0  # as text, they differ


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
        compare_documents(expected, predicted, kinds={}),
        [],
        0.1,
        {"error": 0, "warning": 0, "info": 0},
        predicted,
    )
    apply_gates(res, case, "rules", None)
    return res


def test_gates_fail_below_threshold() -> None:
    assert _result({"a": {"x": "1"}}, {"a": {"x": "1"}}, 1.0).passed
    failing = _result({"a": {"x": "1", "y": "2"}}, {"a": {"x": "1"}}, 0.9)
    assert not failing.passed
    assert "min_f1" in failing.failures[0]


def test_silent_errors_can_be_gated() -> None:
    suite = Suite.model_validate(
        {
            "name": "t",
            "cases": [
                {
                    "id": "c",
                    "input": "x.pdf",
                    "golden": "g.json",
                    "thresholds": {"rules": {"max_silent_errors": 0}},
                }
            ],
        }
    )
    case = suite.cases[0]
    doc = {"a": {"x": "1"}}
    res = CaseResult(case, "rules", compare_documents(doc, doc, kinds={}), [], 0.1, {}, doc)
    res.review_quality = {"silent_errors": 1}
    apply_gates(res, case, "rules", None)
    assert res.failures == ["silent_errors 1 > max_silent_errors 0"]


def test_a_silent_error_in_a_critical_field_can_be_gated() -> None:
    """``max_silent_critical``: counted from the scored fields, critical and not flagged."""
    golden = {"a": {"x": "1", "y": "2"}}
    score = compare_documents(golden, {"a": {"x": "9", "y": "8"}}, ["a.x"], kinds={})
    quality = review_quality(score.fields, flagged=["a.y"])
    assert quality["silent_errors"] == 1 and quality["silent_critical_errors"] == 1
    assert review_quality(score.fields, flagged=["a.x"])["silent_critical_errors"] == 0
    suite = Suite.model_validate(
        {
            "name": "t",
            "cases": [
                {
                    "id": "c",
                    "input": "x.pdf",
                    "golden": "g.json",
                    "thresholds": {"rules": {"max_silent_critical": 0}},
                }
            ],
        }
    )
    case = suite.cases[0]
    res = CaseResult(case, "rules", score, [], 0.1, {}, {})
    res.review_quality = quality
    apply_gates(res, case, "rules", None)
    assert res.failures[-1] == "silent errors in critical fields 1 > max_silent_critical 0"


def test_flagging_everything_does_not_pass_a_gate() -> None:
    """No silent errors because every field is flagged is no pass: min_not_flagged."""
    suite = Suite.model_validate(
        {
            "name": "t",
            "cases": [
                {
                    "id": "c",
                    "input": "x.pdf",
                    "golden": "g.json",
                    "thresholds": {"rules": {"max_silent_errors": 0, "min_not_flagged": 0.4}},
                }
            ],
        }
    )
    case = suite.cases[0]
    doc = {"a": {"x": "1"}}
    res = CaseResult(case, "rules", compare_documents(doc, doc, kinds={}), [], 0.1, {}, doc)
    res.review_quality = {"silent_errors": 0}
    res.ops = {"review": {"not_flagged_rate": 0.0}}
    apply_gates(res, case, "rules", None)
    assert res.failures == ["fields not flagged 0.000 < min_not_flagged 0.40"]
    res.failures.clear()
    res.ops = {"review": {"not_flagged_rate": 0.5}}
    apply_gates(res, case, "rules", None)
    assert res.failures == [] and res.passed


def test_markdown_report_and_baseline_roundtrip(tmp_path: Path) -> None:
    res = _result({"a": {"x": "1", "y": "2"}}, {"a": {"x": "1", "y": "9"}}, 0.0)
    suite_result = SuiteResult(Suite(name="t", cases=[res.case]), "rules", [res])
    md = to_markdown(suite_result)
    assert "| `a.y` | 2 | 9 | **wrong** |" in md
    dump = tmp_path / "r.json"
    dump.write_text(json.dumps(suite_result.to_dict()), encoding="utf-8")
    assert load_baseline(dump) == {"c": {"a.x": "correct", "a.y": "wrong"}}
    assert load_baseline(None) == {}  # no baseline asked for: no regression check
    with pytest.raises(FileNotFoundError, match="does not exist"):
        load_baseline(tmp_path / "renamed.json")  # asked for but gone: never silently off


class _BrokenPipeline(ExtractionPipeline):
    """Fails on every case: a pipeline that cannot read its input."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or Settings()

    def resolve_strategy(self) -> RunStrategy:
        return "rules"

    def run(self, pdf_path: str | Path, *, stop: threading.Event | None = None) -> ExtractionResult:
        raise RuntimeError(f"cannot read {Path(pdf_path).name}")


def test_unknown_case_ids_are_refused_before_anything_runs() -> None:
    suite = Suite.load(ROOT / "evals" / "suite.yaml")
    with pytest.raises(UnknownCases, match="small-digtal-form"):
        run_suite(
            suite, Settings(), case_ids=["small-digtal-form"], pipeline_factory=_BrokenPipeline
        )


def test_a_case_that_raises_is_recorded_as_a_failure(tmp_path: Path) -> None:
    suite = Suite.load(ROOT / "evals" / "suite.yaml")
    result = run_suite(suite, Settings(), pipeline_factory=_BrokenPipeline)
    assert not result.passed and len(result.cases) == len(suite.cases)  # every case still ran
    failed = result.cases[0]
    assert failed.failures == [
        f"extraction failed: RuntimeError: cannot read {failed.case.input.name}"
    ]
    assert failed.score.recall == 0.0 and failed.output == {}
    # Scored with the form's critical fields, none of them extracted: never a vacuous 1.000.
    assert any(f.critical for f in failed.score.fields) and failed.score.critical_accuracy == 0.0
    assert failed.gate == "rules" and not failed.to_dict()["schema_valid"]  # held to its gate
    write_reports(result, tmp_path)  # a failed case still renders in both reports
    report = (tmp_path / "eval_report.md").read_text("utf-8")
    assert "gate failed: extraction failed" in report
    assert "strategy `rules` — FAILED" in report and "NOT GATED" not in report


def test_a_named_profile_gate_never_falls_back_to_a_weaker_one() -> None:
    """A typo in profile.gate, or a case without the profile's stricter gate, leaves the case
    ungated (not a pass), instead of holding it to its strategy's gate."""
    res = _result({"a": {"x": "1"}}, {"a": {"x": "1"}}, 0.0)
    apply_gates(res, res.case, "rules", "crosscheck")  # the real gate is "cross-check"
    assert res.gate is None and not res.passed
    suite_result = SuiteResult(Suite(name="t", cases=[res.case]), "rules", [res])
    assert not suite_result.gated and not suite_result.passed
    assert "NOT GATED" in to_markdown(suite_result) and "no gate" in to_markdown(suite_result)


def test_a_case_records_the_limits_it_was_judged_by() -> None:
    """CaseResult.thresholds: the gate's limits when it has one, None when not gated."""
    suite = Suite.load(ROOT / "evals" / "smoke.yaml")
    result = run_suite(suite, Settings(), case_ids=["small-digital-form"])
    [case] = result.cases
    gate = case.case.gate_for(None, "rules")
    assert gate is not None and case.thresholds == gate[1]
    assert case.to_dict()["thresholds"] == gate[1].model_dump()
    other = Settings()
    other.profile.gate = "no-such-gate"  # a profile gate the case does not have
    ungated = run_suite(suite, other, case_ids=["small-digital-form"])
    assert ungated.cases[0].thresholds is None and ungated.cases[0].to_dict()["thresholds"] is None


def test_a_dataset_that_does_not_load_is_a_mistake_naming_its_file(tmp_path: Path) -> None:
    from agentic_extractor.errors import ConfigError, MissingFile
    from agentic_extractor.evaluation import Suite

    broken = tmp_path / "broken.yaml"
    broken.write_text("name: x\ncases: [{id: a}]\n", encoding="utf-8")
    with pytest.raises(ConfigError, match=r"dataset .*broken\.yaml: cases\.0\.input"):
        Suite.load(broken)
    with pytest.raises(MissingFile):
        Suite.load(tmp_path / "missing.yaml")


def test_a_suite_is_parsed_once_per_version_of_its_file(tmp_path: Path) -> None:
    import os

    from agentic_extractor.evaluation import Suite

    root = Path(__file__).resolve().parents[2]
    suite_file = tmp_path / "s.yaml"
    suite_file.write_text((root / "evals" / "smoke.yaml").read_text("utf-8"), encoding="utf-8")
    first = Suite.cached(suite_file)
    assert Suite.cached(suite_file) is first  # the same file: not parsed again
    suite_file.write_text(suite_file.read_text("utf-8").replace("name: ", "name: x"), "utf-8")
    os.utime(suite_file, ns=(1, 10**18))  # a new version, whatever the clock's resolution
    assert Suite.cached(suite_file) is not first


@pytest.mark.parametrize(
    ("golden", "predicted", "same"),
    [
        ("01/02/1980", "1980-02-01", True),  # a golden label written day first
        ("1 Feb 1980", "1980-02-01", True),
        ("1980-02-01", "1980-02-01", True),
        ("01/02/1980", "1980-01-02", False),  # the day and month swapped is another date
        ("01/02/1980", "O1/02/1980", False),  # a reading that needs an OCR repair is not mended
    ],
)
def test_dates_are_compared_as_dates(golden: str, predicted: str, same: bool) -> None:
    assert (canonical("date", golden) == canonical("date", predicted)) is same


def test_a_critical_value_made_up_where_the_golden_is_blank_is_wrong() -> None:
    """UNEXPECTED counts in critical accuracy: a made-up NI number is not a right one."""
    golden = {"a": {"name": "Doe"}}
    output = {"a": {"name": "Doe", "nino": "QQ123456C"}}
    score = compare_documents(golden, output, ["a.*"], kinds={})
    assert score.critical_accuracy == 0.5
    assert compare_documents(golden, golden, ["a.*"], kinds={}).critical_accuracy == 1.0


def test_a_case_whose_files_are_missing_is_refused_before_anything_runs(tmp_path: Path) -> None:
    """A typo in a case's input or golden path is named at load, not after an extraction."""
    from agentic_extractor.errors import ConfigError
    from agentic_extractor.evaluation.runner import run_suite

    good_pdf = ROOT / "data" / "DataExtractionSmallForTest.pdf"
    good_golden = ROOT / "evals" / "golden" / "DataExtractionSmallForTest.golden.json"
    suite_file = tmp_path / "typo.yaml"
    suite_file.write_text(
        "name: typo\ncases:\n"
        f"  - {{id: good, input: '{good_pdf.as_posix()}', golden: '{good_golden.as_posix()}'}}\n"
        "  - {id: bad, input: nowhere.pdf, golden: g.json}\n",
        encoding="utf-8",
    )
    suite = Suite.load(suite_file)  # listing and editing a dataset does not need its files
    with pytest.raises(ConfigError, match=r"case 'bad': input .*nowhere.pdf does not exist"):
        Suite.load(suite_file, check_files=True)
    with pytest.raises(ConfigError, match="case 'bad'"):
        run_suite(suite, Settings(), pipeline_factory=_BrokenPipeline)
    suite.check_files(["good"])  # only the cases asked for are checked


@pytest.mark.parametrize("text", ["not json", '{"cases": [{"no": "id"}]}', "[1, 2]"])
def test_a_baseline_that_is_not_an_evals_results_is_named(tmp_path: Path, text: str) -> None:
    from agentic_extractor.errors import ConfigError

    path = tmp_path / "base.json"
    path.write_text(text, encoding="utf-8")
    with pytest.raises(ConfigError, match=r"baseline .*base\.json is not an eval's results"):
        load_baseline(path)


def test_a_setup_mistake_mid_run_stops_the_run_with_that_one_error() -> None:
    """A key the provider refuses (401/403) is not a case's failure: every case would fail
    alike, so run_suite raises it instead of scoring each case as missing."""
    from agentic_extractor.errors import VlmConfigError

    tried: list[str] = []

    class Refused(_BrokenPipeline):
        def run(self, pdf_path: str | Path, *, stop: threading.Event | None = None) -> Any:
            tried.append(Path(pdf_path).name)
            raise VlmConfigError("anthropic refused the key (401): check ANTHROPIC_API_KEY")

    with pytest.raises(VlmConfigError, match="refused the key"):
        run_suite(Suite.load(ROOT / "evals" / "suite.yaml"), Settings(), pipeline_factory=Refused)
    assert len(tried) == 1  # not case after case
