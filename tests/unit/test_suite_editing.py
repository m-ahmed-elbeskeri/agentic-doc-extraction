"""Editing suite files as text: the web app's dataset editor keeps a suite's comments."""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from agentic_extractor.evaluation import Suite
from agentic_extractor.evaluation.suite_edit import (
    append_case,
    edit_suite,
    new_suite,
    raw_cases,
    validate_case_id,
)

SUITE = """\
# Why this suite exists.
name: demo
description: two cases

# Critical: identity fields.
critical_fields:
  - "*.surname"

cases:
  - id: first
    input: a.pdf
    golden: golden/a.json
    # the gate is low on purpose
    thresholds:
      rules: {min_f1: 0.5}

  - id: second
    input: b.pdf
    golden: golden/b.json
"""


@pytest.fixture
def suite_file(tmp_path: Path) -> Path:
    path = tmp_path / "suite.yaml"
    path.write_text(SUITE, encoding="utf-8")
    return path


def test_edit_renames_and_sets_fields_keeping_comments(suite_file: Path) -> None:
    edit_suite(suite_file, name="renamed: yes", description="", critical_fields=["*.forenames"])
    text = suite_file.read_text(encoding="utf-8")
    assert text.count("#") == SUITE.count("#")
    suite = Suite.load(suite_file)
    assert suite.name == "renamed: yes" and suite.description == ""
    assert suite.critical_fields == ["*.forenames"] and [c.id for c in suite.cases] == [
        "first",
        "second",
    ]


def test_edit_removes_a_case_and_adds_one(suite_file: Path) -> None:
    edit_suite(
        suite_file,
        remove=["first"],
        add=[{"id": "third", "input": "c.pdf", "golden": "golden/c.json", "tags": ["x"]}],
    )
    assert [c["id"] for c in raw_cases(suite_file)] == ["second", "third"]
    assert "# Why this suite exists." in suite_file.read_text(encoding="utf-8")


def test_removing_every_case_leaves_an_empty_list(suite_file: Path) -> None:
    edit_suite(suite_file, remove=["first", "second"])
    assert yaml.safe_load(suite_file.read_text(encoding="utf-8"))["cases"] == []
    edit_suite(suite_file, add=[{"id": "back", "input": "a.pdf", "golden": "g.json"}])
    assert [c["id"] for c in raw_cases(suite_file)] == ["back"]


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"remove": ["nope"]}, "not in suite.yaml"),
        ({"add": [{"id": "first", "input": "x", "golden": "y"}]}, "already in suite.yaml"),
        ({"add": [{"id": "bad", "input": "x"}]}, "would not load"),  # no golden: invalid suite
    ],
)
def test_bad_edits_are_refused_and_leave_the_file_alone(
    suite_file: Path, kwargs: dict[str, object], message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        edit_suite(suite_file, **kwargs)  # type: ignore[arg-type]
    assert suite_file.read_text(encoding="utf-8") == SUITE


def test_new_suite_creates_a_loadable_file_and_refuses_to_overwrite(tmp_path: Path) -> None:
    path = tmp_path / "scans.yaml"
    entry = {"id": "first", "input": "a.pdf", "golden": "golden/a.json"}
    new_suite(path, "Scans", "only scans", ["*.surname"], [entry])
    suite = Suite.load(path)
    assert suite.name == "Scans" and [c.id for c in suite.cases] == ["first"]
    assert path.read_text(encoding="utf-8").startswith("# Dataset created in the web app")
    with pytest.raises(ValueError, match="already exists"):
        new_suite(path, "Again", "", [], [])


def test_new_suite_leaves_no_file_behind_when_its_cases_are_bad(tmp_path: Path) -> None:
    path = tmp_path / "broken.yaml"
    with pytest.raises(ValueError, match="would not load"):
        new_suite(path, "Broken", "", [], [{"id": "x"}])
    assert not path.exists()


def test_append_case_adds_a_case_keeping_the_files_comments(suite_file: Path) -> None:
    append_case(suite_file, "from-app", "Added: with a colon", "../data/x.pdf", "golden/x.json")
    suite = Suite.load(suite_file)
    added = suite.cases[-1]
    assert added.id == "from-app" and added.description == "Added: with a colon"
    assert added.tags == ["added-via-app"]
    assert suite_file.read_text(encoding="utf-8").count("#") == SUITE.count("#")
    with pytest.raises(ValueError, match="already in"):
        append_case(suite_file, "from-app", "", "x.pdf", "golden/y.json")


def test_an_added_case_has_no_gates_until_someone_sets_them(suite_file: Path) -> None:
    """Fail closed: a case nobody has measured is NOT GATED under every gate, never passed
    by a made-up threshold."""
    append_case(suite_file, "from-app", "", "../data/x.pdf", "golden/x.json")
    added = Suite.load(suite_file).cases[-1]
    assert added.thresholds == {}
    assert added.gate_for(None, "rules") is None and added.gate_for("cascade", "hybrid") is None


def test_a_suite_with_a_case_id_twice_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "suite.yaml"
    path.write_text(SUITE.replace("id: second", "id: first"), encoding="utf-8")
    with pytest.raises(ValueError, match="more than once: first"):
        Suite.load(path)


@pytest.mark.parametrize("case_id", ["", "a", "Upper", "../escape", "has space", "x" * 65])
def test_case_ids_that_cannot_name_a_file_are_refused(case_id: str) -> None:
    with pytest.raises(ValueError, match="case id"):
        validate_case_id(case_id)


def test_two_requests_for_one_new_dataset_name_never_both_write_it(tmp_path: Path) -> None:
    """Created only if it is not there: of two at once, one gets "already exists"."""
    import threading

    path = tmp_path / "race.yaml"
    entry = {"id": "first", "input": "a.pdf", "golden": "golden/a.json"}
    outcomes: list[str] = []
    start = threading.Barrier(2)

    def create(name: str) -> None:
        start.wait()
        try:
            new_suite(path, name, "", [], [entry])
            outcomes.append("made")
        except ValueError as exc:
            outcomes.append(str(exc))

    threads = [threading.Thread(target=create, args=(n,)) for n in ("One", "Two")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(outcomes) == ["made", "race.yaml already exists"]
    assert Suite.load(path).name in {"One", "Two"}


def test_a_new_datasets_header_names_its_own_folder(tmp_path: Path) -> None:
    path = tmp_path / "elsewhere" / "scans.yaml"
    path.parent.mkdir()
    new_suite(path, "Scans", "", [], [])
    assert f"--suite {path.resolve()}" in path.read_text(encoding="utf-8")  # not evals/scans.yaml
