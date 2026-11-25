"""The local server's guards: only this machine's host names, and no cross-site writes."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import shutil
from pathlib import Path

from fastapi.testclient import TestClient

from agentic_extractor.server import create_app
from agentic_extractor.server.guards import cross_site_reason

ROOT = Path(__file__).resolve().parents[2]
NEW_DATASET = {"name": "Guarded", "cases": ["small-digital-form"]}


@pytest.fixture
def project(tmp_path: Path) -> Path:
    for name in ("configs", "evals"):
        shutil.copytree(ROOT / name, tmp_path / name, ignore=shutil.ignore_patterns("reports"))
    (tmp_path / "data").mkdir()
    return tmp_path


def local(project: Path, url: str = "http://localhost:8000") -> TestClient:
    return TestClient(create_app(project, job_workers=1), base_url=url)


@pytest.mark.parametrize(
    "url", ["http://localhost:8000", "http://127.0.0.1:8000", "http://[::1]:8000"]
)
def test_this_machines_names_are_answered(
    project: Path, monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    monkeypatch.delenv("AGX_ALLOWED_HOSTS")
    assert local(project, url).get("/api/meta").status_code == 200


def test_another_host_name_is_refused_unless_allowed(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("AGX_ALLOWED_HOSTS")
    rebound = local(project, "http://attacker.example:8000")  # DNS rebinding to 127.0.0.1
    assert rebound.get("/api/meta").status_code == 400
    monkeypatch.setenv("AGX_ALLOWED_HOSTS", "extract.example.com, *.internal")
    assert local(project, "http://extract.example.com").get("/api/meta").status_code == 200
    assert local(project, "http://agx.internal").get("/api/meta").status_code == 200
    assert local(project, "http://attacker.example").get("/api/meta").status_code == 400
    monkeypatch.setenv("AGX_ALLOWED_HOSTS", "*")
    assert local(project, "http://attacker.example").get("/api/meta").status_code == 200


@pytest.mark.parametrize(
    "headers",
    [
        {"Sec-Fetch-Site": "cross-site"},
        {"Origin": "https://evil.example"},
        {"Origin": "http://localhost:3000"},  # another local page: same site, other origin
        {"Origin": "null"},
    ],
)
def test_a_cross_site_write_is_refused_before_it_runs(
    project: Path, monkeypatch: pytest.MonkeyPatch, headers: dict[str, str]
) -> None:
    monkeypatch.delenv("AGX_ALLOWED_HOSTS")
    client = local(project)
    resp = client.post("/api/datasets", json=NEW_DATASET, headers=headers)
    assert resp.status_code == 403 and "may not change anything" in resp.json()["detail"]
    assert not (project / "evals" / "guarded.yaml").exists()
    upload = client.post("/api/jobs", files={"file": ("a.pdf", b"%PDF")}, headers=headers)
    assert upload.status_code == 403  # a form POST needs no preflight: refused here
    assert client.get("/api/meta", headers=headers).status_code == 200  # reads are not writes


def test_the_apps_own_writes_and_scripts_go_through(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("AGX_ALLOWED_HOSTS")
    client = local(project)
    own = {"Origin": "http://localhost:8000", "Sec-Fetch-Site": "same-origin"}
    made = client.post("/api/datasets", json=NEW_DATASET, headers=own)
    assert made.status_code == 201, made.text
    gone = client.delete(f"/api/datasets/{made.json()['file']}")  # no Origin: curl, a script
    assert gone.status_code == 200


def test_cross_site_reason_reads_only_writes() -> None:
    assert cross_site_reason("GET", {"sec-fetch-site": "cross-site"}) is None
    assert cross_site_reason("PUT", {"origin": "http://a:1", "host": "a:1"}) is None
    assert cross_site_reason("PUT", {"origin": "http://a:1", "host": "a:2"}) is not None


@pytest.mark.parametrize(
    ("method", "path"),
    [("GET", "/api/health"), ("GET", "/api/meta"), ("GET", "/nowhere"), ("POST", "/api/env/X")],
)
def test_every_answer_carries_the_security_headers(project: Path, method: str, path: str) -> None:
    """Never framed, never sniffed: on an answer, a refusal (403, 404) and the app's files."""
    client = TestClient(create_app(project), base_url="http://localhost")
    headers = {"origin": "http://evil.example"} if method == "POST" else {}
    resp = client.request(method, path, headers=headers)
    assert resp.headers["x-frame-options"] == "DENY"
    assert resp.headers["content-security-policy"] == "frame-ancestors 'none'"
    assert resp.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize(("fetch_site", "refused"), [
    ("same-site", True), ("cross-site", True), ("same-origin", False), ("none", False),
])  # fmt: skip
def test_a_named_server_refuses_writes_from_another_page_of_its_site(
    project: Path, monkeypatch: pytest.MonkeyPatch, fetch_site: str, refused: bool
) -> None:
    """With AGX_ALLOWED_HOSTS set, a page on another name of the same domain is same-site to
    the browser: not this app, so its writes are refused too."""
    monkeypatch.setenv("AGX_ALLOWED_HOSTS", "extract.example.com")
    client = local(project, "http://extract.example.com")
    resp = client.post("/api/datasets", json=NEW_DATASET, headers={"Sec-Fetch-Site": fetch_site})
    assert (resp.status_code == 403) is refused
    assert (project / "evals" / "guarded.yaml").exists() is not refused


def test_a_local_server_still_takes_same_site_writes_it_checks_by_origin() -> None:
    assert cross_site_reason("POST", {"sec-fetch-site": "same-site"}) is None
    assert cross_site_reason("POST", {"sec-fetch-site": "same-site"}, named=True) is not None
