"""The server as a whole: its documented API, limits, failures and the web app it serves."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from agentic_extractor.server import create_app


def test_the_api_describes_its_answers(client: TestClient) -> None:
    """Every JSON route names its response model, so /api/docs shows what it returns."""
    spec = client.get("/api/openapi.json").json()
    images = {"/api/runs/{run_id}/pages/{number}", "/api/documents/{name}/pages/{number}"}
    missing = []
    for path, operations in spec["paths"].items():
        for method, operation in operations.items():
            ok = next(iter(c for code, c in operation["responses"].items() if code.startswith("2")))
            schema = ok.get("content", {}).get("application/json", {}).get("schema", {})
            if path not in images and "$ref" not in json.dumps(schema):  # a named model
                missing.append(f"{method.upper()} {path}")
    assert not missing
    report = spec["components"]["schemas"]["RunReport"]["properties"]
    assert {"summary", "metrics", "vlm_usage", "fields"} <= set(report)


def test_an_unexpected_failure_is_a_generic_500(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from agentic_extractor.pipeline import ExtractionPipeline

    def run(self: Any, pdf: Any, *, stop: Any = None) -> Any:
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(ExtractionPipeline, "run", run)
    local = TestClient(client.app, raise_server_exceptions=False)
    resp = local.post("/api/extract", data={"sample": "DataExtractionSmallForTest.pdf"})
    assert resp.status_code == 500 and "secret" not in resp.text


def test_the_server_refuses_to_start_with_a_bad_limit(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from agentic_extractor.errors import ConfigError

    for name, raw in (("AGX_MAX_PAGES", "fifty"), ("AGX_JOB_WORKERS", "0")):
        monkeypatch.setenv(name, raw)
        with pytest.raises(ConfigError, match=name):
            create_app(project)
        monkeypatch.delenv(name)


def test_the_web_app_never_serves_a_file_outside_its_folder(tmp_path: Path) -> None:
    from fastapi import FastAPI

    from agentic_extractor.server.static import mount_web_app

    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<html>app</html>", encoding="utf-8")
    (static / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("do not serve", encoding="utf-8")
    app = FastAPI()
    assert mount_web_app(app, static)
    web = TestClient(app)
    assert web.get("/favicon.svg").text == "<svg/>"
    for sneaky in ("/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt"):
        resp = web.get(sneaky)
        assert "do not serve" not in resp.text, sneaky
    assert web.get("/runs/some-run").text == "<html>app</html>"  # a client-side route
    assert web.get("/api/nothing-here").status_code == 404


def test_without_a_built_web_app_the_root_says_how_to_build_it(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    from fastapi import FastAPI

    from agentic_extractor.server.static import mount_web_app

    app = FastAPI()
    with caplog.at_level("WARNING"):
        assert mount_web_app(app, tmp_path / "no-static") is False
    assert "make web" in caplog.text
    with TestClient(app) as plain:
        page = plain.get("/")
    assert page.status_code == 503 and "make web" in page.text


def test_a_chunked_body_over_the_limit_is_refused_once_it_passes_it(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No Content-Length to judge it by: the bytes are counted as they arrive."""
    monkeypatch.setenv("AGX_MAX_UPLOAD_MB", "1")

    def chunks() -> Iterator[bytes]:
        for _ in range(40):  # 40 x 100 KB: past 1 MB plus the 1 MB margin
            yield b"x" * 100_000

    with TestClient(create_app(project, job_workers=1)) as small:
        resp = small.post(
            "/api/validate", content=chunks(), headers={"content-type": "application/json"}
        )
        assert resp.status_code == 413, resp.text
        assert small.get("/api/health").status_code == 200
