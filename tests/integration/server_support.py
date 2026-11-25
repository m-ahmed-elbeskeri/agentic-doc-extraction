"""What the server tests share: polling a job, running an eval, saving a run as a case."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from agentic_extractor.server.env_store import EnvStore


def server_env(client: TestClient) -> EnvStore:
    """The variables the server reads (taken when it started): what tests change, as the
    Settings page would, instead of the process environment."""
    store: EnvStore = client.app.state.context.env  # type: ignore[attr-defined]
    return store


def finished(client: TestClient, job: dict[str, Any], timeout: float = 60) -> dict[str, Any]:
    """Poll a job until it has finished; its last status."""
    deadline = time.time() + timeout
    while True:
        status: dict[str, Any] = client.get(f"/api/jobs/{job['id']}").json()
        if status["status"] in ("done", "failed", "cancelled") or time.time() > deadline:
            return status
        time.sleep(0.05)


def evaluate(client: TestClient, body: dict[str, Any]) -> dict[str, Any]:
    """Queue an eval (POST /api/eval answers 202 with a job) and return the finished run."""
    resp = client.post("/api/eval", json=body)
    assert resp.status_code == 202, resp.text
    status = finished(client, resp.json())
    assert status["status"] == "done", status
    run: dict[str, Any] = status["result"]
    return run


def extract_small(client: TestClient) -> dict[str, Any]:
    resp = client.post(
        "/api/extract", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "offline.yaml"}
    )
    assert resp.status_code == 200, resp.text
    body: dict[str, Any] = resp.json()
    return body


def upload_run(client: TestClient, project: Path, as_name: str, *, tweak: bytes = b"") -> Any:
    """Extract an upload of the digital form (``tweak`` appended makes it another file)."""
    pdf = (project / "data" / "DataExtractionSmallForTest.pdf").read_bytes() + tweak
    resp = client.post(
        "/api/extract",
        files={"file": (as_name, pdf, "application/pdf")},
        data={"profile": "offline.yaml"},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def add(client: TestClient, run: dict[str, Any], case_id: str, **extra: Any) -> Any:
    """Save ``run`` as a case of the default dataset (or ``dataset_file=`` another)."""
    body = {"case_id": case_id, "run_id": run["run_id"], "document": run["document"]}
    return client.post("/api/dataset", json={"dataset_file": "suite.yaml", **body, **extra})
