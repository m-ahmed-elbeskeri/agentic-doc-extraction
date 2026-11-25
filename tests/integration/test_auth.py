"""The optional API token (AGX_API_TOKEN): every /api route needs it (only /api/session and
/api/health are open), as a bearer header or the session cookie POST /api/session sets."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from agentic_extractor.server import create_app
from agentic_extractor.server.auth import COOKIE, session_valid, session_value
from agentic_extractor.server.env_store import EnvStore

ROOT = Path(__file__).resolve().parents[2]
SMALL = "DataExtractionSmallForTest.pdf"
TOKEN = "s3cret-token-for-tests"
NEW_DATASET = {"name": "Auth", "cases": ["small-digital-form"]}
PAGE = f"/api/documents/{SMALL}/pages/1"
# Reads that hold personal data, and writes that cost money or change things.
READS = [
    "/api/jobs/no-such-job",
    "/api/eval/runs",
    "/api/eval/runs/x/cases/y",
    "/api/env",
    "/api/datasets",
    "/api/dataset",
    "/api/datasets/cases",
    "/api/profiles/default.yaml",
    "/api/runs/x/pages/1",
    PAGE,
]


def server_env(client: TestClient) -> EnvStore:
    """The variables the server reads (taken when it started): what tests change, as the
    Settings page would, instead of the process environment."""
    store: EnvStore = client.app.state.context.env  # type: ignore[attr-defined]
    return store


@pytest.fixture
def client(project: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(project / ".cache" / "ocr"))
    monkeypatch.setenv("AGX__VLM__CACHE_DIR", "")
    monkeypatch.setenv("AGX_API_TOKEN", TOKEN)
    for name in ("AGX_DATA_DIR", "AGX_SUITE", "AGX_CONFIGS_DIR", "AGX_REPORTS_DIR"):
        monkeypatch.delenv(name, raising=False)
    with TestClient(create_app(project, job_workers=1)) as running:
        yield running


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("path", READS)
def test_a_read_without_the_token_is_refused(client: TestClient, path: str) -> None:
    resp = client.get(path)
    assert resp.status_code == 401, path
    assert "Authorization: Bearer" in resp.json()["detail"]
    assert resp.headers["www-authenticate"] == "Bearer"


def test_a_write_without_the_token_is_refused_before_it_runs(
    client: TestClient, project: Path
) -> None:
    assert client.post("/api/datasets", json=NEW_DATASET).status_code == 401
    assert not (project / "evals" / "auth.yaml").exists()
    assert client.post("/api/extract").status_code == 401
    assert client.post("/api/eval", json={}).status_code == 401
    assert client.delete("/api/jobs/no-such-job").status_code == 401
    assert client.delete("/api/datasets/suite.yaml").status_code == 401
    assert client.put("/api/env/AGX_CONFIG", json={"value": "x"}).status_code == 401


@pytest.mark.parametrize(
    "header",
    [bearer("wrong"), bearer(TOKEN + "x"), {"Authorization": TOKEN}, {"Authorization": "Basic x"}],
)
def test_a_wrong_token_is_refused(client: TestClient, header: dict[str, str]) -> None:
    assert client.get("/api/datasets", headers=header).status_code == 401
    assert client.post("/api/datasets", json=NEW_DATASET, headers=header).status_code == 401
    assert client.post("/api/session", headers=header).status_code == 401
    assert COOKIE not in client.cookies


def test_the_bearer_token_opens_reads_and_writes(client: TestClient, project: Path) -> None:
    assert client.get("/api/datasets", headers=bearer(TOKEN)).status_code == 200
    made = client.post("/api/datasets", json=NEW_DATASET, headers=bearer(TOKEN))
    assert made.status_code == 201, made.text
    gone = client.delete(f"/api/datasets/{made.json()['file']}", headers=bearer(TOKEN))
    assert gone.status_code == 200


def test_meta_and_the_api_docs_need_the_token_too(client: TestClient) -> None:
    """/api/meta names the sample PDFs and the server's folders: not for anyone who asks."""
    for path in ("/api/meta", "/api/docs", "/api/openapi.json"):
        assert client.get(path).status_code == 401, path
        assert client.get(path, headers=bearer(TOKEN)).status_code == 200, path


def test_the_session_cookie_lets_page_images_load(client: TestClient) -> None:
    assert client.get(PAGE).status_code == 401
    started = client.post("/api/session", headers=bearer(TOKEN))
    assert started.status_code == 200 and started.json() == {"token_required": True}
    cookie = started.headers["set-cookie"]
    value = client.cookies[COOKIE]
    assert session_valid(value, TOKEN, 60, time.time()) and TOKEN not in cookie
    assert all(attr in cookie for attr in ("HttpOnly", "Path=/api", "SameSite=strict"))
    assert "Max-Age=43200" in cookie and "Secure" not in cookie  # 12 hours; plain http
    page = client.get(PAGE)  # the cookie alone, as an <img src> sends it
    assert page.status_code == 200 and page.headers["content-type"] == "image/png"
    assert client.get("/api/eval/runs").status_code == 200

    ended = client.delete("/api/session")  # needs no token
    assert ended.status_code == 200
    assert client.get(PAGE).status_code == 401


def test_a_session_ends_when_the_token_changes(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    client.post("/api/session", headers=bearer(TOKEN))
    server_env(client).set("AGX_API_TOKEN", "a-new-token")
    assert client.get(PAGE).status_code == 401


def test_a_forged_cookie_is_refused(client: TestClient) -> None:
    client.cookies.set(COOKIE, TOKEN)  # the token itself is not a session
    assert client.get(PAGE).status_code == 401
    issued = int(time.time())
    forged = f"{issued + 1}.{session_value(TOKEN, issued).split('.')[1]}"  # a later time
    client.cookies.set(COOKIE, forged, path="/api")
    assert client.get(PAGE).status_code == 401


def test_a_cookie_whose_time_is_a_non_ascii_digit_is_refused_not_a_500(
    client: TestClient,
) -> None:
    # Byte 0xB2 is read as "²", a digit to str.isdigit() that int() refuses.
    assert not session_valid("².x", TOKEN, 3600, time.time())
    resp = client.get(PAGE, headers={"Cookie": b"agx_session=\xb2.abc"})  # type: ignore[arg-type]
    assert resp.status_code == 401


def test_a_session_expires(client: TestClient) -> None:
    hours = 12
    stale = session_value(TOKEN, int(time.time()) - hours * 3600 - 5)
    client.cookies.set(COOKIE, stale, path="/api")
    assert client.get(PAGE).status_code == 401
    fresh = session_value(TOKEN, int(time.time()) - 60)
    client.cookies.set(COOKIE, fresh, path="/api")
    assert client.get(PAGE).status_code == 200
    assert not session_valid(session_value(TOKEN, 100), TOKEN, 3600, now=100 + 3601)
    assert not session_valid(session_value(TOKEN, 200), TOKEN, 3600, now=100)  # from the future


def test_the_cookie_can_be_marked_secure_behind_a_tls_proxy(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The server sees http behind a proxy that ends TLS: AGX_COOKIE_SECURE=1 says it is not."""
    server_env(client).set("AGX_COOKIE_SECURE", "1")
    cookie = client.post("/api/session", headers=bearer(TOKEN)).headers["set-cookie"]
    assert "Secure" in cookie
    server_env(client).set("AGX_COOKIE_SECURE", "0")
    https = TestClient(client.app, base_url="https://testserver")
    cookie = https.post("/api/session", headers=bearer(TOKEN)).headers["set-cookie"]
    assert "Secure" not in cookie


def test_the_settings_listing_shows_none_of_the_token(client: TestClient) -> None:
    listing = client.get("/api/env", headers=bearer(TOKEN)).json()
    token = next(v for v in listing["vars"] if v["name"] == "AGX_API_TOKEN")
    assert token["set"] is True and token["preview"] == "set"


def test_the_token_cannot_be_changed_from_the_app(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    server_env(client).set("AGX_ENV_EDIT", "1")
    resp = client.put("/api/env/AGX_API_TOKEN", json={"value": "mine"}, headers=bearer(TOKEN))
    assert resp.status_code == 400


@pytest.mark.parametrize("unset", ["", None])
def test_everything_is_open_without_a_token(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, unset: str | None
) -> None:
    if unset is None:
        server_env(client).set("AGX_API_TOKEN", None)
    else:
        server_env(client).set("AGX_API_TOKEN", unset)  # as docker compose passes an unset one
    assert client.get(PAGE).status_code == 200
    assert client.get("/api/datasets").status_code == 200
    made = client.post("/api/datasets", json=NEW_DATASET)
    assert made.status_code == 201, made.text
    assert client.delete(f"/api/datasets/{made.json()['file']}").status_code == 200
    assert client.post("/api/session").json() == {"token_required": False}
    assert COOKIE not in client.cookies


def test_the_health_check_is_open_and_says_nothing_else(client: TestClient) -> None:
    """The container's HEALTHCHECK has no token: /api/health answers it, and only that."""
    resp = client.get("/api/health")
    assert resp.status_code == 200 and resp.json() == {"status": "ok"}


OPEN = {"/api/session", "/api/health"}


def test_every_api_route_but_the_open_two_needs_the_token(client: TestClient) -> None:
    """Enumerated from the app itself (its OpenAPI schema, plus the docs routes that are not
    in it), so a route added later is covered without a list to keep: each method of each /api
    route answers 401 without the token."""
    paths: dict[str, Any] = client.app.openapi()["paths"]  # type: ignore[attr-defined]
    routes = [(m.upper(), p) for p, ops in paths.items() for m in ops]
    routes += [("GET", "/api/docs"), ("GET", "/api/openapi.json")]
    checked = 0
    for method, route in routes:
        if not route.startswith("/api") or route in OPEN:
            continue
        path = route.replace("{", "").replace("}", "")  # a placeholder as a value
        resp = client.request(method, path)
        assert resp.status_code == 401, (method, route, resp.status_code)
        checked += 1
    assert checked >= 20  # every router mounted


@pytest.mark.parametrize("path", sorted(OPEN))
def test_only_the_session_and_health_routes_are_open(client: TestClient, path: str) -> None:
    method = "GET" if path == "/api/health" else "DELETE"
    assert client.request(method, path).status_code != 401
