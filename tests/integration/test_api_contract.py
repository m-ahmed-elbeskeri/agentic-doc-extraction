"""The API's JSON as the web app types it: drift between the server and web/src/api/types.ts.

Every JSON endpoint the web app calls (web/src/api/) has its response recorded: normalised
(times, run names and ids, dates and absolute paths become stable placeholders of the same JSON
type) and compared with its file in web/src/contract/. tsc checks those files against the
TypeScript types (web/src/contract/contract.test.ts), so a field the web app needs that the
server stops sending, or sends as another type, fails there. A new endpoint in web/src/api/ without
a contract file fails `test_every_endpoint_the_app_calls_is_recorded`.

When the API changes on purpose, rewrite the files and check the web app against them:
    AGX_UPDATE_CONTRACT=1 uv run pytest tests/integration/test_api_contract.py
    cd web && npm run check
"""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import json
import os
import re
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from agentic_extractor.server import create_app
from agentic_extractor.server.env_store import allowed

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = ROOT / "web" / "src" / "contract"
SMALL = "DataExtractionSmallForTest.pdf"
SMALL_CASE = "small-digital-form"

# Keys whose values are timings: every number under them becomes 1 (or 1.0).
TIME_KEY = re.compile(r"(_s|^s|per_minute)$")
# Keys whose numbers depend on the machine or the clock rather than on the document.
VOLATILE_NUMBERS = {"waited_s", "position", "pages_per_minute", "created", "started", "finished"}

# Each path the web app's API layer (web/src/api/) calls (``{}`` for a value in it), and
# the contract files of its answers. The page images are PNG, not JSON.
ENDPOINTS: dict[str, tuple[str, ...]] = {
    "/api/meta": ("meta",),
    "/api/jobs": ("job-accepted",),
    "/api/jobs/{}": ("job", "extract", "job-cancelled"),
    "/api/eval": ("job-accepted", "eval-run"),  # a job; its result is the run
    "/api/eval/runs": ("eval-runs",),
    "/api/eval/runs/{}": ("eval-run",),
    "/api/eval/runs/{}/cases/{}": ("eval-run-case", "eval-run-case-repeat"),  # ?repeat=k
    "/api/datasets": ("datasets", "dataset-saved"),
    "/api/datasets/cases": ("dataset-cases",),
    "/api/datasets/{}": ("dataset-saved", "dataset-deleted"),
    "/api/dataset": ("dataset", "case-added"),
    "/api/dataset/{}": ("dataset-case", "case-saved"),
    "/api/env": ("env",),
    "/api/env/{}": ("env",),
}
IMAGES = {"/api/runs/{}/pages/{}", "/api/documents/{}/pages/{}"}
# Called for what it does, its answer unread: POST /api/session sets the token's cookie.
UNREAD = {"/api/session"}
# Keys whose text changes from release to release or from run to run.
VOLATILE_TEXT = {
    "version": "<version>",
    # A run's provenance: the commit, the version and the digests change with the code.
    "git_sha": "<git-sha>",
    "package_version": "<version>",
    "settings_sha": "<sha256>",
    "suite_sha": "<sha256>",
}
ISO_TIME = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}:?\d{2}|Z)?")


@pytest.fixture
def client(project: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(project / ".cache" / "ocr"))
    monkeypatch.setenv("AGX__VLM__CACHE_DIR", "")
    # The Settings listing shows which variables are set: none, on every machine.
    for name in {*allowed(), "AGX__VLM__HANDOFF_DIR", "AGX_ENV_EDIT"}:
        monkeypatch.delenv(name, raising=False)
    with TestClient(create_app(project, job_workers=1)) as running:
        yield running


def _ok(resp: Any) -> Any:
    assert resp.status_code == 200, resp.text
    return resp.json()


def _same_type(value: Any) -> Any:
    """A stable stand-in for a number: 1 for an int, 1.0 for a float (bool and null kept)."""
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int):
        return 1
    if isinstance(value, float):
        return 1.0
    if isinstance(value, dict):
        return {k: _same_type(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_same_type(v) for v in value]
    return value


class Normaliser:
    """Replaces what changes from run to run; `known` maps volatile strings to placeholders."""

    def __init__(self, project: Path) -> None:
        # Longest first, so a path is replaced before a shorter value inside it.
        self.known: dict[str, str] = {
            str(project): "<project>",
            project.as_posix(): "<project>",
            project.name: "<project>",  # the Settings page names the project folder
            str(ROOT): "<repo>",
            ROOT.as_posix(): "<repo>",
        }

    def text(self, value: str) -> str:
        for actual, placeholder in sorted(self.known.items(), key=lambda kv: -len(kv[0])):
            if actual and actual in value:
                value = value.replace(actual, placeholder)
        if "<project>" in value or "<repo>" in value:
            value = value.replace("\\", "/")
        return ISO_TIME.sub("2000-01-01T00:00:00", value)

    def __call__(self, value: Any, key: str = "") -> Any:
        if (TIME_KEY.search(key) or key in VOLATILE_NUMBERS) and not isinstance(value, str):
            return _same_type(value)
        if key in VOLATILE_TEXT and isinstance(value, str):
            return VOLATILE_TEXT[key]
        if key == "slowest_agent" and isinstance(value, dict):  # which agent wins is timing
            return {**_same_type(value), "agent": "<agent>"}
        if isinstance(value, dict):
            return {self.text(k): self(v, k) for k, v in value.items()}
        if isinstance(value, list):
            return [self(v, key) for v in value]
        if isinstance(value, str):
            return self.text(value)
        return value


def _first_difference(want: Any, got: Any, path: str = "$") -> str:
    """Where two JSON values first differ, for the failure message."""
    if isinstance(want, dict) and isinstance(got, dict):
        for key in sorted(set(want) | set(got)):
            if key not in got:
                return f"{path}.{key}: no longer sent"
            if key not in want:
                return f"{path}.{key}: new"
            if want[key] != got[key]:
                return _first_difference(want[key], got[key], f"{path}.{key}")
    if isinstance(want, list) and isinstance(got, list):
        if len(want) != len(got):
            return f"{path}: {len(want)} items, now {len(got)}"
        for i, (a, b) in enumerate(zip(want, got, strict=True)):
            if a != b:
                return _first_difference(a, b, f"{path}[{i}]")
    return f"{path}: {json.dumps(want)[:80]} -> {json.dumps(got)[:80]}"


def _accepted(resp: Any, normalise: Normaliser) -> dict[str, Any]:
    assert resp.status_code == 202, resp.text
    job: dict[str, Any] = resp.json()
    normalise.known[job["id"]] = "<job>"
    return job


def _finished(client: TestClient, job: dict[str, Any]) -> dict[str, Any]:
    deadline = time.time() + 120
    while True:
        status: dict[str, Any] = _ok(client.get(f"/api/jobs/{job['id']}"))
        if status["status"] != "queued" and status["status"] != "running":
            assert status["status"] == "done", status
            return status
        assert time.time() < deadline, "the job did not finish"
        time.sleep(0.05)


def _responses(client: TestClient, normalise: Normaliser) -> dict[str, Any]:
    """Every response the contract covers, by the file it is kept in (reads before writes)."""
    form = {"sample": SMALL, "profile": "offline.yaml"}
    queued = _accepted(client.post("/api/jobs", data=form), normalise)
    job = _finished(client, queued)
    extract = job.pop("result")
    normalise.known[extract["run_id"]] = "<extract-run>"

    eval_body = {"profile": "offline.yaml", "cases": [SMALL_CASE], "label": "contract"}
    evaluation = _finished(client, _accepted(client.post("/api/eval", json=eval_body), normalise))
    name = evaluation["result"]["name"]
    normalise.known[name] = "<eval-run>"
    run = _ok(client.get(f"/api/eval/runs/{name}"))
    assert evaluation["result"] == run  # the job's result is the run, as saved

    responses = {
        "meta": _ok(client.get("/api/meta")),
        "job-accepted": queued,
        "job": job,
        "extract": extract,
        "eval-runs": _ok(client.get("/api/eval/runs")),
        "eval-run": run,
        "eval-run-case": _ok(client.get(f"/api/eval/runs/{name}/cases/{SMALL_CASE}")),
        # One repeat's report (?repeat=k, 1-based): the same shape as the case's own.
        "eval-run-case-repeat": _ok(
            client.get(f"/api/eval/runs/{name}/cases/{SMALL_CASE}", params={"repeat": 1})
        ),
        "datasets": _ok(client.get("/api/datasets")),
        "dataset-cases": _ok(client.get("/api/datasets/cases")),
        "dataset": _ok(client.get("/api/dataset")),
        "dataset-case": _ok(client.get(f"/api/dataset/{SMALL_CASE}")),
        "env": _ok(client.get("/api/env")),
    }
    # Writes: a case added from the extraction and saved again, a dataset made and deleted.
    new_case = {"case_id": "contract-case", "run_id": extract["run_id"], **_document(extract)}
    responses["case-added"] = _ok(client.post("/api/dataset", json=new_case))
    label = {
        "document": extract["document"],
        "dataset_file": responses["case-added"]["dataset_file"],
    }
    responses["case-saved"] = _ok(client.put("/api/dataset/contract-case", json=label))
    made = client.post("/api/datasets", json={"name": "Contract", "cases": [SMALL_CASE]})
    assert made.status_code == 201, made.text
    responses["dataset-saved"] = made.json()
    responses["dataset-deleted"] = _ok(client.delete("/api/datasets/contract.yaml"))
    responses["job-cancelled"] = _cancelled(client, normalise, eval_body)
    return responses


def _document(extract: dict[str, Any]) -> dict[str, Any]:
    return {"document": extract["document"], "description": "contract"}


def _cancelled(client: TestClient, normalise: Normaliser, eval_body: dict[str, Any]) -> Any:
    """A queued eval cancelled while the one worker is busy."""
    gate = threading.Event()
    jobs = client.app.state.context.jobs  # type: ignore[attr-defined]
    jobs.submit(lambda _: (gate.wait(10), {})[1], {})
    try:
        queued = _accepted(client.post("/api/eval", json=eval_body), normalise)
        normalise.known[queued["name"]] = "<eval-run>"
        return _ok_status(client.delete(f"/api/jobs/{queued['id']}"), 202)
    finally:
        gate.set()


def _ok_status(resp: Any, status: int) -> Any:
    assert resp.status_code == status, resp.text
    return resp.json()


def test_every_endpoint_the_app_calls_is_recorded() -> None:
    """A path the API layer calls must be in ENDPOINTS (with its contract files), IMAGES or
    UNREAD."""
    source = "\n".join(
        path.read_text(encoding="utf-8")
        for path in sorted((ROOT / "web" / "src" / "api").glob("*.ts"))
        if not path.name.endswith(".test.ts")
    )
    called = set()
    for raw in re.findall(r"[`\"'](/api/[^`\"']*)", source):
        path = re.sub(r"\$\{[^}]*\}", "{}", raw).replace("{}{}", "{}")
        called.add(re.sub(r"(?<=[^/])\{\}$", "", path))  # a query-string helper, not a path part
    assert called, "no endpoints found in web/src/api/"
    missing = sorted(called - set(ENDPOINTS) - IMAGES - UNREAD)
    assert not missing, f"record these endpoints' responses (ENDPOINTS): {missing}"
    files = {name for names in ENDPOINTS.values() for name in names}
    assert all((CONTRACT / f"{name}.json").exists() for name in files)


def test_responses_match_the_contract_files(client: TestClient, project: Path) -> None:
    normalise = Normaliser(project)
    responses = {name: normalise(body) for name, body in _responses(client, normalise).items()}
    if os.environ.get("AGX_UPDATE_CONTRACT") == "1":
        for name, body in responses.items():
            text = json.dumps(body, indent=2, ensure_ascii=False) + "\n"
            (CONTRACT / f"{name}.json").write_text(text, encoding="utf-8")
        return
    drift = []
    for name, body in responses.items():
        path = CONTRACT / f"{name}.json"
        if not path.exists():
            drift.append(f"{path.name}: missing")
            continue
        kept = json.loads(path.read_text(encoding="utf-8"))
        if kept != body:
            drift.append(f"{path.name}: {_first_difference(kept, body)}")
    assert not drift, (
        "The API's JSON no longer matches web/src/contract/. If the change is meant, run "
        "AGX_UPDATE_CONTRACT=1 pytest tests/integration/test_api_contract.py, then npm run "
        "check in web/ to see what the web app's types need:\n  " + "\n  ".join(drift)
    )


# The request bodies the server accepts, by the web app's name for each (web/src/api/types.ts).
REQUESTS = {
    "EvalRequest": "EvalBody",
    "NewCase": "DatasetBody",
    "DatasetEdit": "DatasetMeta",
    "EnvEdit": "EnvBody",
    "ValidateRequest": "ValidateBody",
}


def test_request_bodies_match_the_contract_file() -> None:
    """The server's request models as JSON Schema (web/src/contract/requests.json): the web
    app checks each request type against them, so a renamed or newly required field fails
    there instead of as a 422 at run time."""
    from agentic_extractor.server import schemas

    recorded = {
        name: getattr(schemas, model).model_json_schema() for name, model in REQUESTS.items()
    }
    path = CONTRACT / "requests.json"
    if os.environ.get("AGX_UPDATE_CONTRACT") == "1":
        path.write_text(json.dumps(recorded, indent=2) + "\n", encoding="utf-8")
        return
    assert path.exists(), (
        "record it: AGX_UPDATE_CONTRACT=1 pytest tests/integration/test_api_contract.py"
    )
    assert json.loads(path.read_text(encoding="utf-8")) == recorded, (
        "the server's request bodies changed: re-record (AGX_UPDATE_CONTRACT=1) and run "
        "npm run check in web/"
    )
