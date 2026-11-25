"""The dataset routes: listing, editing and deleting datasets, and saving a run as a case."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import json
import shutil
import threading
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from tests.integration.server_support import (
    add,
    evaluate,
    extract_small,
    server_env,
    upload_run,
)
from tests.integration.test_another_form import club_form  # noqa: F401  (a fixture)


def test_dataset_listing_detail_and_add(client: TestClient, project: Path) -> None:
    listing = client.get("/api/dataset").json()
    ids = {c["id"] for c in listing["cases"]}
    assert {"full-scanned-form", "small-digital-form"} <= ids
    full = next(c for c in listing["cases"] if c["id"] == "full-scanned-form")
    assert full["pages"] == 8 and full["fields"] == 47

    detail = client.get("/api/dataset/full-scanned-form").json()
    assert "trustee_details[0].title" in detail["annotations"]
    assert client.get("/api/documents/DataExtraction.pdf/pages/2").content.startswith(b"\x89PNG")

    run = extract_small(client)
    created = client.post(
        "/api/dataset",
        json={
            "case_id": "copy-of-small",
            "run_id": run["run_id"],
            "document": run["document"],
            "dataset_file": "suite.yaml",
        },
    )
    assert created.status_code == 200, created.text
    assert (project / "evals" / "golden" / "copy-of-small.golden.json").exists()
    assert "id: copy-of-small" in (project / "evals" / "suite.yaml").read_text("utf-8")
    dup = client.post(
        "/api/dataset",
        json={
            "case_id": "copy-of-small",
            "run_id": run["run_id"],
            "document": run["document"],
            "dataset_file": "suite.yaml",
        },
    )
    assert dup.status_code == 409

    invalid = client.put(
        "/api/dataset/copy-of-small", json={"document": {"donor_details": {"deceased": "no"}}}
    )
    assert invalid.status_code == 422


def test_several_datasets_can_be_listed_shown_and_evaluated(
    client: TestClient, project: Path
) -> None:
    (project / "evals" / "notes.yaml").write_text("just: a config, not a suite\n", encoding="utf-8")
    listing = client.get("/api/datasets").json()
    files = [d["file"] for d in listing]
    assert files[0] == "suite.yaml" and listing[0]["default"]  # the default comes first
    assert "smoke.yaml" in files and "notes.yaml" not in files  # non-suites are skipped
    smoke = client.get("/api/dataset", params={"dataset_file": "smoke.yaml"}).json()
    assert smoke["file"] == "smoke.yaml" and [c["id"] for c in smoke["cases"]] == [
        "small-digital-form"
    ]
    assert client.get("/api/dataset/small-digital-form?dataset_file=smoke.yaml").status_code == 200
    assert client.get("/api/dataset/full-scanned-form?dataset_file=smoke.yaml").status_code == 404
    for bad in ("../configs/offline.yaml", "missing.yaml"):
        assert client.get("/api/dataset", params={"dataset_file": bad}).status_code == 404

    body = evaluate(client, {"dataset_file": "smoke.yaml", "strategy": "rules"})
    assert body["dataset_name"] == "smoke" and body["config"]["dataset_file"] == "smoke.yaml"
    assert [c["id"] for c in body["cases"]] == ["small-digital-form"]
    assert client.get("/api/eval/runs").json()[0]["dataset_name"] == "smoke"
    assert client.post("/api/eval", json={"dataset_file": "nope.yaml"}).status_code == 404


def test_datasets_can_be_created_edited_and_deleted(client: TestClient, project: Path) -> None:
    listing = {d["file"]: d for d in client.get("/api/datasets").json()}
    default = listing["suite.yaml"]
    assert default["cases"] == 2 and default["pages"] == 9 and default["fields"] > 47

    pool = {c["id"]: c for c in client.get("/api/datasets/cases").json()}
    assert set(pool["small-digital-form"]["datasets"]) == {"suite.yaml", "smoke.yaml"}
    assert "entry" not in pool["small-digital-form"]

    made = client.post(
        "/api/datasets",
        json={"name": "Scans only", "description": "OCR cases", "cases": ["full-scanned-form"]},
    )
    assert made.status_code == 201, made.text
    assert made.json()["file"] == "scans-only.yaml" and made.json()["pages"] == 8
    # It took the default dataset's critical fields and loads as a suite the eval can run.
    detail = client.get("/api/dataset", params={"dataset_file": "scans-only.yaml"}).json()
    assert detail["critical_fields"] and [c["id"] for c in detail["cases"]] == ["full-scanned-form"]
    assert client.post("/api/datasets", json={"name": "Scans only"}).status_code == 409
    assert client.post("/api/datasets", json={"name": "x", "cases": ["nope"]}).status_code == 400

    edited = client.put(
        "/api/datasets/scans-only.yaml",
        json={
            "name": "Both",
            "description": "",
            "critical_fields": ["*.surname"],
            "cases": ["small-digital-form"],
        },
    )
    assert edited.status_code == 200, edited.text
    after = client.get("/api/dataset", params={"dataset_file": "scans-only.yaml"}).json()
    assert after["name"] == "Both" and after["critical_fields"] == ["*.surname"]
    assert [c["id"] for c in after["cases"]] == ["small-digital-form"]

    # Editing the default dataset keeps the comments that explain it.
    suite_file = project / "evals" / "suite.yaml"
    comments = suite_file.read_text(encoding="utf-8").count("#")
    renamed = client.put(
        "/api/datasets/suite.yaml",
        json={
            "name": "renamed",
            "description": default["description"],
            "cases": ["full-scanned-form", "small-digital-form"],
        },
    )
    assert renamed.status_code == 200, renamed.text
    assert suite_file.read_text(encoding="utf-8").count("#") == comments

    assert client.delete("/api/datasets/suite.yaml").status_code == 400
    assert client.delete("/api/datasets/scans-only.yaml").json() == {"deleted": "scans-only.yaml"}
    # Not gone for good: the file is in evals/.deleted/, to be put back by hand.
    assert (project / "evals" / ".deleted" / "scans-only.yaml").is_file()
    assert not (project / "evals" / "scans-only.yaml").exists()
    assert (project / "evals" / "golden" / "DataExtraction.golden.json").exists()
    assert client.delete("/api/datasets/scans-only.yaml").status_code == 404


def test_adding_a_case_checks_everything_before_writing(client: TestClient, project: Path) -> None:
    run = upload_run(client, project, "fresh.pdf")
    suite_before = (project / "evals" / "suite.yaml").read_text(encoding="utf-8")
    assert add(client, run, "small-digital-form").status_code == 409  # id already in the suite
    assert add(client, run, "../escape").status_code == 400
    assert not (project / "data" / "fresh.pdf").exists()  # nothing copied for a refused case
    assert (project / "evals" / "suite.yaml").read_text(encoding="utf-8") == suite_before


def test_a_different_pdf_with_a_taken_name_is_kept_under_its_own_name(
    client: TestClient, project: Path
) -> None:
    # Another file (same form, one more byte) uploaded under the bundled form's file name.
    tweak = b"\n% another copy\n"
    run = upload_run(client, project, "DataExtractionSmallForTest.pdf", tweak=tweak)
    resp = add(client, run, "scan-renamed")
    assert resp.status_code == 200, resp.text
    kept = resp.json()["input"]
    assert kept.startswith("DataExtractionSmallForTest-") and kept.endswith(".pdf")
    original = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes()
    assert (project / "data" / kept).read_bytes() == original + tweak  # the bundled one untouched
    case = next(c for c in client.get("/api/dataset").json()["cases"] if c["id"] == "scan-renamed")
    assert case["input"] == kept
    # The same file again is recognised, not copied a third time.
    again = upload_run(client, project, "DataExtractionSmallForTest.pdf", tweak=tweak)
    assert add(client, again, "scan-renamed-2").json()["input"] == kept
    assert len(list((project / "data").glob("DataExtractionSmallForTest*.pdf"))) == 2


def test_added_case_paths_follow_moved_folders(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Data in another folder, and a dataset in a folder with no golden/ subfolder yet.
    (project / "pdfs").mkdir()
    (project / "sets").mkdir()
    (project / "sets" / "mine.yaml").write_text("name: mine\ncases: []\n", encoding="utf-8")
    server_env(client).set("AGX_DATA_DIR", "pdfs")
    server_env(client).set("AGX_SUITE", "sets/mine.yaml")
    run = upload_run(client, project, "small.pdf")
    resp = add(client, run, "moved", dataset_file="mine.yaml")
    assert resp.status_code == 200, resp.text
    assert (project / "sets" / "golden" / "moved.golden.json").exists()
    assert "input: ../pdfs/small.pdf" in (project / "sets" / "mine.yaml").read_text("utf-8")
    listing = client.get("/api/dataset").json()
    assert [(c["id"], c["input"], c["pages"]) for c in listing["cases"]] == [
        ("moved", "small.pdf", 1)
    ]


def test_two_saves_of_one_new_case_at_once_leave_one_whole_case(
    client: TestClient, project: Path
) -> None:
    """Both race for the same id: one wins, the other is refused, and its rollback must not
    delete the winner's golden file."""
    from concurrent.futures import ThreadPoolExecutor

    body = extract_small(client)
    case = {
        "case_id": "raced",
        "run_id": body["run_id"],
        "document": body["document"],
        "dataset_file": "suite.yaml",
    }
    barrier = threading.Barrier(2)

    def save() -> int:
        barrier.wait()
        return client.post("/api/dataset", json=case).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = sorted(pool.map(lambda _: save(), range(2)))
    assert codes == [200, 409]
    golden = project / "evals" / "golden" / "raced.golden.json"
    assert json.loads(golden.read_text(encoding="utf-8")) == body["document"]
    suite = (project / "evals" / "suite.yaml").read_text(encoding="utf-8")
    assert suite.count("id: raced") == 1
    assert (project / "data" / "DataExtractionSmallForTest.pdf").exists()


def test_a_case_whose_pdf_is_in_a_subfolder_shows_its_pages(
    client: TestClient, project: Path
) -> None:
    """As the held-out set keeps its PDFs in data/heldout/: the Dataset pages and a run's case
    find them through the dataset, not only in the data folder itself."""
    scans = project / "data" / "scans"
    scans.mkdir()
    shutil.copy(project / "data" / "DataExtractionSmallForTest.pdf", scans / "nested.pdf")
    case = {
        "id": "nested-case",
        "input": "../data/scans/nested.pdf",
        "golden": "golden/DataExtractionSmallForTest.golden.json",
        "thresholds": {"rules": {"min_f1": 1.0}},
    }
    (project / "evals" / "nested.yaml").write_text(
        json.dumps({"name": "nested", "cases": [case]}), encoding="utf-8"
    )
    assert client.get("/api/documents/nested.pdf/pages/1").status_code == 200
    assert client.get("/api/documents/nowhere.pdf/pages/1").status_code == 404
    run = evaluate(client, {"dataset_file": "nested.yaml", "strategy": "rules"})
    report = client.get(f"/api/eval/runs/{run['name']}/cases/nested-case")
    assert report.status_code == 200, report.text
    assert report.json()["pages"]


def test_a_dataset_of_another_form_is_checked_against_its_own_form(
    client: TestClient,
    project: Path,
    club_form: Path,  # noqa: F811  (the fixture)
) -> None:
    """A suite names its form (`template:`); its labels, and documents checked for it, are
    validated against that form, not the default profile's."""
    from tests.integration.test_another_form import EXPECTED

    shutil.copy(club_form.parent / "membership.pdf", project / "data" / "membership.pdf")
    golden = project / "evals" / "golden" / "membership.golden.json"
    shutil.copy(club_form.parent / "membership.golden.json", golden)
    suite = {
        "name": "club",
        "template": str(club_form),
        "cases": [
            {
                "id": "junior",
                "input": "../data/membership.pdf",
                "golden": "golden/membership.golden.json",
            }
        ],
    }
    (project / "evals" / "club.yaml").write_text(json.dumps(suite), encoding="utf-8")

    def valid(body: dict[str, Any]) -> bool:
        resp = client.post("/api/validate", json=body)
        assert resp.status_code == 200, resp.text
        return bool(resp.json()["valid"])

    assert not valid({"document": EXPECTED})  # the default form (AJ Bell) has no `member`
    assert valid({"document": EXPECTED, "dataset_file": "club.yaml"})
    saved = client.put(
        "/api/dataset/junior", json={"document": EXPECTED, "dataset_file": "club.yaml"}
    )
    assert saved.status_code == 200, saved.text
    wrong = {"member": {"full_name": 3}}
    refused = client.put(
        "/api/dataset/junior", json={"document": wrong, "dataset_file": "club.yaml"}
    )
    assert refused.status_code == 422
    # A run of the AJ Bell form is not saved into the club's dataset.
    run_id = extract_small(client)["run_id"]
    body = {
        "document": EXPECTED,
        "dataset_file": "club.yaml",
        "case_id": "club-x",
        "run_id": run_id,
    }
    mixed = client.post("/api/dataset", json=body)
    assert mixed.status_code == 400 and "aj_bell_bare_trust" in mixed.json()["detail"]


def test_saving_a_run_whose_upload_is_gone_says_so(client: TestClient, project: Path) -> None:
    """As its page images do (410): the upload was pruned, so the run cannot become a case."""
    run = upload_run(client, project, "gone.pdf")
    for upload in (project / ".cache" / "uploads").glob("*.pdf"):
        upload.unlink()
    resp = add(client, run, "gone-case")
    assert resp.status_code == 410 and "no longer kept" in resp.json()["detail"]


def test_a_case_saved_without_a_dataset_goes_to_the_apps_own(
    client: TestClient, project: Path
) -> None:
    """Not into the gated default dataset, which a case without gates would fail."""
    run = upload_run(client, project, "mine.pdf")
    body = {"case_id": "my-case", "run_id": run["run_id"], "document": run["document"]}
    saved = client.post("/api/dataset", json=body)
    assert saved.status_code == 200, saved.text
    assert saved.json()["dataset_file"] == "app-cases.yaml"
    assert "my-case" not in (project / "evals" / "suite.yaml").read_text(encoding="utf-8")
    listed = {d["file"] for d in client.get("/api/datasets").json()}
    assert "app-cases.yaml" in listed


def test_a_held_out_pdf_saved_as_a_case_stays_in_its_subfolder(
    client: TestClient, project: Path
) -> None:
    """A PDF already in the data folder is not copied (as heldout-murphy.pdf once became a
    copy named murphy.pdf): only an upload's hash prefix is dropped."""
    heldout = project / "data" / "heldout"
    heldout.mkdir(exist_ok=True)
    shutil.copy(project / "data" / "DataExtractionSmallForTest.pdf", heldout / "heldout-x.pdf")
    case = {"id": "x", "input": "../data/heldout/heldout-x.pdf", "golden": "golden/x.json"}
    (project / "evals" / "held.yaml").write_text(
        json.dumps({"name": "held", "cases": [case]}), encoding="utf-8"
    )
    resp = client.post("/api/extract", data={"sample": "heldout-x.pdf", "profile": "offline.yaml"})
    assert resp.status_code == 200, resp.text
    saved = add(client, resp.json(), "held-copy")
    assert saved.status_code == 200, saved.text
    assert saved.json()["input"] == "heldout-x.pdf"
    assert not (project / "data" / "x.pdf").exists()
    suite = (project / "evals" / "suite.yaml").read_text(encoding="utf-8")
    assert "../data/heldout/heldout-x.pdf" in suite


def test_a_dataset_deleted_twice_keeps_both_copies(tmp_path: Path) -> None:
    from agentic_extractor.server.datasets import move_to_trash

    for text in ("first", "second"):
        (tmp_path / "mine.yaml").write_text(text, encoding="utf-8")
        move_to_trash(tmp_path / "mine.yaml")
    kept = sorted(p.name for p in (tmp_path / ".deleted").iterdir())
    assert kept == ["mine.2.yaml", "mine.yaml"]
    assert (tmp_path / ".deleted" / "mine.yaml").read_text(encoding="utf-8") == "first"


def test_a_save_that_fails_halfway_leaves_no_golden_file_and_no_copied_pdf(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The golden file is claimed and the PDF copied before the dataset is written: if that
    write fails, both are taken back, so a retry is not refused as a duplicate."""
    from agentic_extractor.server.routes import datasets as route

    def fail(*_: Any, **__: Any) -> None:
        raise ValueError("the dataset changed while it was being saved")

    monkeypatch.setattr(route, "append_case", fail)
    run = upload_run(client, project, "rollback.pdf", tweak=b"%rollback")
    saved = add(client, run, "rolled-back")
    assert saved.status_code == 409 and "changed while" in saved.json()["detail"]
    assert not (project / "evals" / "golden" / "rolled-back.golden.json").exists()
    assert not (project / "data" / "rollback.pdf").exists()
    assert "rolled-back" not in (project / "evals" / "suite.yaml").read_text(encoding="utf-8")


@pytest.mark.parametrize(
    ("golden", "notes"),
    [
        ("DataExtraction.golden.json", "DataExtraction.annotations.yaml"),
        ("plain.json", "plain.annotations.yaml"),  # not the golden file read as YAML
        ("a.b.golden.json", "a.b.annotations.yaml"),
    ],
)
def test_a_cases_labelling_notes_are_found_beside_its_golden_file(golden: str, notes: str) -> None:
    from agentic_extractor.server.routes.datasets import annotations_file

    assert annotations_file(Path("evals/golden") / golden) == Path("evals/golden") / notes


@pytest.mark.parametrize("text", ["key: [unclosed", "- a list\n- not a mapping"])
def test_labelling_notes_that_cannot_be_read_show_as_none(
    client: TestClient, project: Path, text: str
) -> None:
    notes = project / "evals" / "golden" / "DataExtraction.annotations.yaml"
    notes.write_text(text, encoding="utf-8")
    resp = client.get("/api/dataset/full-scanned-form")
    assert resp.status_code == 200 and resp.json()["annotations"] == {}


def test_saving_a_label_keeps_the_one_it_replaces(client: TestClient, project: Path) -> None:
    """The golden file is overwritten in place, so the previous label is copied first into
    golden/.history/ (named with the time), to be put back by hand."""
    golden = project / "evals" / "golden" / "DataExtractionSmallForTest.golden.json"
    before = golden.read_text(encoding="utf-8")
    document = json.loads(before)
    document["donor_details"]["surname"] = "Changed"
    for _ in range(2):  # two saves in the same second keep two copies
        saved = client.put(
            "/api/dataset/small-digital-form",
            json={"document": document, "dataset_file": "suite.yaml"},
        )
        assert saved.status_code == 200, saved.text
    kept = sorted((golden.parent / ".history").glob("DataExtractionSmallForTest.golden.*.json"))
    assert len(kept) == 2 and before in {k.read_text(encoding="utf-8") for k in kept}
    assert json.loads(golden.read_text(encoding="utf-8"))["donor_details"]["surname"] == "Changed"


def test_a_default_dataset_that_does_not_load_is_a_400_naming_it(
    client: TestClient, project: Path
) -> None:
    """A user's mistake in a suite file, whatever route reads it: one line, never a 500."""
    (project / "evals" / "suite.yaml").write_text("name: broken\ncases: [{id: x}]\n", "utf-8")
    for resp in (
        client.get("/api/dataset"),
        client.post("/api/eval", json={"strategy": "rules"}),
    ):
        assert resp.status_code == 400, resp.text
        assert "suite.yaml" in resp.json()["detail"] and "\n" not in resp.json()["detail"]


def test_one_unreadable_golden_or_pdf_does_not_break_the_datasets_listing(
    client: TestClient, project: Path
) -> None:
    (project / "data" / "broken.pdf").write_bytes(b"%PDF-1.7\nnot really a PDF")
    (project / "evals" / "golden" / "broken.golden.json").write_text("{half", encoding="utf-8")
    (project / "evals" / "broken.yaml").write_text(
        "name: broken\ncases:\n"
        "  - id: broken-case\n    input: ../data/broken.pdf\n"
        "    golden: golden/broken.golden.json\n",
        encoding="utf-8",
    )
    resp = client.get("/api/datasets")
    assert resp.status_code == 200, resp.text
    listing = {d["file"]: d for d in resp.json()}
    assert listing["broken.yaml"]["pages"] == 0 and listing["broken.yaml"]["fields"] == 0
    assert listing["suite.yaml"]["pages"] == 9  # the others are listed as before
    assert client.get("/api/datasets/cases").status_code == 200


def test_listing_the_datasets_looks_each_up_once_not_once_per_dataset(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from agentic_extractor.server.dataset_index import DatasetIndex

    calls: list[int] = []
    real = DatasetIndex.datasets

    def counted(self: DatasetIndex) -> Any:
        calls.append(1)
        return real(self)

    monkeypatch.setattr(DatasetIndex, "datasets", counted)

    def lookups() -> int:
        calls.clear()
        assert client.get("/api/datasets").status_code == 200
        return len(calls)

    before = lookups()
    smoke = (project / "evals" / "smoke.yaml").read_text(encoding="utf-8")
    for i in range(5):
        (project / "evals" / f"copy-{i}.yaml").write_text(smoke, encoding="utf-8")
    assert lookups() == before  # five more datasets, no more lookups of them all
