"""The Settings page and /api/meta: variables, folders, profiles and the controls offered."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import json
import shutil
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from agentic_extractor.config import Settings
from tests.integration.server_support import (
    server_env,
)


def test_meta(client: TestClient, project: Path) -> None:
    # Profiles that trace on their own: to a known destination, and to one with no profile.
    for name, endpoint in (("traced", "http://localhost:6006/v1/traces"), ("own", "http://x/")):
        (project / "configs" / f"{name}.yaml").write_text(
            f"tracing: {{enabled: true, endpoint: '{endpoint}'}}\n", encoding="utf-8"
        )
    meta = client.get("/api/meta").json()
    offline = next(p for p in meta["profiles"] if p["file"] == "offline.yaml")
    assert offline["name"] == "Offline" and offline["strategy"] == "rules"
    assert offline["values"]["ocr.dpi"] == 200
    assert {t["key"] for t in meta["tunables"]} >= {"vlm.model", "pipeline.max_review_rounds"}
    tracing = next(t for t in meta["tunables"] if t["key"] == "tracing")
    assert {"value": "tracing-phoenix.yaml", "label": "Phoenix"} in tracing["options"]
    # A profile that traces on its own is shown with the destination it sends to (or "off"),
    # never with its own file name, which is no destination.
    profiles = {p["file"]: p for p in meta["profiles"]}
    options = {o["value"] for o in tracing["options"]}
    assert all(p["values"]["tracing"] in options for p in profiles.values() if "values" in p)
    assert profiles["traced.yaml"]["values"]["tracing"] == "tracing-phoenix.yaml"
    assert profiles["own.yaml"]["values"]["tracing"] == "off"
    assert profiles["tracing-phoenix.yaml"]["values"]["tracing"] == "tracing-phoenix.yaml"
    assert "DataExtraction.pdf" in meta["samples"]
    assert meta["default_sample"] == "DataExtraction.pdf"
    assert meta["profile_order"][0] == "offline.yaml"
    model_only = {t["key"] for t in meta["tunables"] if t["model_only"]}
    assert "vlm.model" in model_only and "ocr.dpi" not in model_only
    assert meta["template"]["id"] == "aj_bell_bare_trust"
    groups = meta["template"]["groups"]
    assert groups["donor_details"] == "Donor"
    assert groups["trustee_details[1]"] == "Trustee 2"  # the section's short label
    # The form's own words for field names, which the web app does not hard-code.
    assert meta["template"]["labels"]["not_born_in_uk"] == "Non-UK"
    assert meta["template"]["labels"]["security_questions"] == ""
    assert "uk" in meta["template"]["acronyms"]


def test_env_listing_masks_and_edit_is_local_only(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    server_env(client).set("ANTHROPIC_API_KEY", "sk-ant-abcdefghijklmnop")
    listing = client.get("/api/env").json()
    anthropic = next(v for v in listing["vars"] if v["name"] == "ANTHROPIC_API_KEY")
    assert anthropic["set"] and anthropic["preview"] == "...mnop"  # the last four only
    assert "abcdefgh" not in json.dumps(listing)
    assert not listing["editable"]  # the test client is not a loopback address
    assert client.put("/api/env/OPENAI_API_KEY", json={"value": "x"}).status_code == 403

    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("OPENAI_API_KEY", None)
    ok = client.put("/api/env/OPENAI_API_KEY", json={"value": "sk-test-123456789", "persist": True})
    assert ok.status_code == 200
    assert "OPENAI_API_KEY=sk-test-123456789" in (project / ".env").read_text(encoding="utf-8")
    cleared = client.put("/api/env/OPENAI_API_KEY", json={"value": None, "persist": True})
    assert not next(v for v in cleared.json()["vars"] if v["name"] == "OPENAI_API_KEY")["set"]
    assert "OPENAI_API_KEY" not in (project / ".env").read_text(encoding="utf-8")
    assert client.put("/api/env/PATH", json={"value": "x"}).status_code == 400


def test_each_variable_says_whether_this_request_may_change_it(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def editable() -> dict[str, bool]:
        return {v["name"]: v["editable"] for v in client.get("/api/env").json()["vars"]}

    assert not any(editable().values())  # not a loopback client: nothing
    server_env(client).set("AGX_ENV_EDIT", "1")
    allowed = editable()
    assert allowed.pop("AGX_API_TOKEN") is False  # never from the app
    assert all(allowed.values()) and "OPENAI_API_KEY" in allowed


def test_folders_can_be_changed_from_settings(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_DATA_DIR", None)
    listing = client.get("/api/env").json()
    data = next(v for v in listing["vars"] if v["name"] == "AGX_DATA_DIR")
    assert data["group"] == "Paths" and not data["set"] and data["exists"]
    assert data["effective"] == "data"  # inside the project: shown relative to it

    # A folder that does not exist is refused; an existing one applies to the next request.
    missing = client.put("/api/env/AGX_DATA_DIR", json={"value": "nowhere"})
    assert missing.status_code == 400 and missing.json()["detail"] == "nowhere does not exist"
    # The server's own folders are never named: the project by its name, paths inside it.
    assert listing["root"] == project.name
    text = json.dumps(listing)
    # The path as JSON writes it (Windows' backslashes doubled), and with forward slashes.
    for written in (json.dumps(str(project))[1:-1], project.as_posix()):
        assert written not in text, written
    other = project / "other-pdfs"
    other.mkdir()
    shutil.copy(project / "data" / "DataExtractionSmallForTest.pdf", other / "only-one.pdf")
    assert client.put("/api/env/AGX_DATA_DIR", json={"value": "other-pdfs"}).status_code == 200
    assert client.get("/api/meta").json()["samples"] == ["only-one.pdf"]

    # A reports folder may be new: it is created when a run is saved.
    moved = client.put("/api/env/AGX_REPORTS_DIR", json={"value": "runs-elsewhere"})
    assert moved.status_code == 200
    # Only the baselines (kept beside the suite file) are listed until a run is saved there.
    assert all(r["name"].startswith("baseline:") for r in client.get("/api/eval/runs").json())
    assert client.put("/api/env/AGX_SUITE", json={"value": "configs"}).status_code == 400


def test_settings_keeps_the_folders_inside_the_project(
    client: TestClient,
    project: Path,
    tmp_path_factory: pytest.TempPathFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unless the server was started with AGX_ALLOW_EXTERNAL_PATHS=1."""
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_ALLOW_EXTERNAL_PATHS", None)
    elsewhere = tmp_path_factory.mktemp("elsewhere")
    for value in (str(elsewhere), "../outside-the-project"):
        refused = client.put("/api/env/AGX_REPORTS_DIR", json={"value": value})
        assert refused.status_code == 400
        detail = refused.json()["detail"]
        assert f"inside the project folder ({project.name})" in detail
        assert str(project) not in detail
    assert client.put("/api/env/AGX_REPORTS_DIR", json={"value": "evals/runs"}).status_code == 200
    # The switch is not one the app can set.
    sneaky = client.put("/api/env/AGX_ALLOW_EXTERNAL_PATHS", json={"value": "1"})
    assert sneaky.status_code == 400

    server_env(client).set("AGX_ALLOW_EXTERNAL_PATHS", "1")
    allowed = client.put("/api/env/AGX_REPORTS_DIR", json={"value": str(elsewhere)})
    assert allowed.status_code == 200


def test_meta_names_the_folders_relative_to_the_project(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Whatever folder the server runs from, and following a folder moved on Settings."""
    assert client.get("/api/meta").json()["folders"] == {
        "configs_dir": "configs",
        "suite_dir": "evals",
        "reports_dir": "evals/reports",
    }
    shutil.copytree(project / "configs", project / "profiles")
    server_env(client).set("AGX_CONFIGS_DIR", "profiles")
    assert client.get("/api/meta").json()["folders"]["configs_dir"] == "profiles"


@pytest.mark.parametrize("from_root", [True, False])
def test_default_profile_written_from_the_folders_resolves(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch, from_root: bool
) -> None:
    """What the Settings page writes, AGX_CONFIG=<configs_dir>/<file>, is the profile the
    server then uses, whatever folder it runs from."""
    if from_root:
        monkeypatch.chdir(project)
    shutil.copytree(project / "configs", project / "profiles")
    server_env(client).set("AGX_CONFIGS_DIR", "profiles")
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_CONFIG", "")  # restored after the test, whatever the PUT sets
    configs_dir = client.get("/api/meta").json()["folders"]["configs_dir"]
    value = f"{configs_dir}/offline.yaml"
    assert client.put("/api/env/AGX_CONFIG", json={"value": value}).status_code == 200
    run = client.post("/api/extract", data={"sample": "DataExtractionSmallForTest.pdf"})
    assert run.status_code == 200 and run.json()["config"]["name"] == "Offline"
    assert client.get("/api/meta").status_code == 200  # meta reads the default profile too


def test_every_provider_is_offered(client: TestClient) -> None:
    tunables = {t["key"]: t for t in client.get("/api/meta").json()["tunables"]}
    assert tunables["vlm.provider"]["options"] == ["anthropic", "litellm", "baml", "handoff"]
    assert "max" in tunables["vlm.effort"]["options"]


def test_a_settings_value_cannot_add_lines_to_the_env_file(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    server_env(client).set("AGX_ENV_EDIT", "1")
    sneaky = {"value": "sk-test\nAGX_ENV_EDIT=1", "persist": True}
    assert client.put("/api/env/ANTHROPIC_API_KEY", json=sneaky).status_code == 422


def test_meta_plans_each_profile_once(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """/api/meta lists every profile's plan on each call: worked out once, not per call."""
    from agentic_extractor.pipeline import ExtractionPipeline
    from agentic_extractor.server.routes import meta

    meta._plan_of.cache_clear()
    calls: list[str] = []
    real = ExtractionPipeline.plan

    def counted(self: Any, strategy: Any) -> Any:
        calls.append(strategy)
        return real(self, strategy)

    monkeypatch.setattr(ExtractionPipeline, "plan", counted)
    first = client.get("/api/meta").json()
    planned = len(calls)
    assert planned and client.get("/api/meta").json() == first
    assert len(calls) == planned  # the second call reused every plan


def test_meta_reads_each_profile_again_only_when_it_changes(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from agentic_extractor.server.routes import meta

    meta._loaded.cache_clear()
    read: list[str] = []
    from agentic_extractor.loading import load_settings as real

    def counted(path: Any, **kwargs: Any) -> Settings:
        read.append(Path(path).name)
        return real(path, **kwargs)

    monkeypatch.setattr(meta, "load_settings", counted)
    first = client.get("/api/meta").json()
    assert "offline.yaml" in read
    read.clear()
    assert client.get("/api/meta").json() == first and read == []
    profile = project / "configs" / "offline.yaml"
    text = profile.read_text(encoding="utf-8")
    profile.write_text(text.replace("name: ", "name: Renamed ", 1), encoding="utf-8")
    listed = {p["file"]: p for p in client.get("/api/meta").json()["profiles"]}
    assert read == ["offline.yaml"] and listed["offline.yaml"]["name"].startswith("Renamed")


def test_meta_names_the_default_profile_when_it_is_in_the_configs_folder(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    server_env(client).set("AGX_CONFIG", None)
    assert client.get("/api/meta").json()["default_profile"] is None
    server_env(client).set("AGX_CONFIG", "configs/offline.yaml")
    assert client.get("/api/meta").json()["default_profile"] == "offline.yaml"
    elsewhere = tmp_path / "mine.yaml"
    elsewhere.write_text((project / "configs" / "offline.yaml").read_text("utf-8"), "utf-8")
    server_env(client).set("AGX_CONFIG", str(elsewhere))
    assert client.get("/api/meta").json()["default_profile"] is None  # not in configs/


def test_the_default_profile_can_only_be_one_in_the_configs_folder(
    client: TestClient, project: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    server_env(client).set("AGX_ENV_EDIT", "1")
    server_env(client).set("AGX_CONFIG", None)
    outside = tmp_path / "secrets.yaml"
    outside.write_text("profile: {name: x}\n", encoding="utf-8")
    for value in (str(outside), "../secrets.yaml", "configs/missing.yaml", "evals/suite.yaml"):
        resp = client.put("/api/env/AGX_CONFIG", json={"value": value})
        assert resp.status_code == 400 and "configs/" in resp.json()["detail"], value
    assert (
        client.put("/api/env/AGX_CONFIG", json={"value": "configs/offline.yaml"}).status_code == 200
    )


def test_a_settings_error_does_not_echo_the_values_given(client: TestClient, project: Path) -> None:
    (project / "configs" / "leaky.yaml").write_text(
        "ocr:\n  dpi: hunter2-secret\n", encoding="utf-8"
    )
    resp = client.post(
        "/api/jobs", data={"sample": "DataExtractionSmallForTest.pdf", "profile": "leaky.yaml"}
    )
    assert resp.status_code == 422 and "ocr.dpi" in resp.json()["detail"]
    assert "hunter2" not in resp.text


def test_a_cascade_profile_is_ready_only_with_both_models_credentials(settings: Settings) -> None:
    """`ready` asks about every model a run calls: the escalation model's too, with its own
    prices (``Settings.model_configs``, which the pipeline's credential check uses as well)."""
    settings.pipeline.strategy = "hybrid"
    settings.vlm.model = "claude-haiku-5-5"
    assert [c.model for c in settings.model_configs()] == ["claude-haiku-5-5"]
    settings.vlm.escalate_model = "claude-sonnet-5-5"
    settings.vlm.escalate_price_input_per_mtok = 7.0
    main, stronger = settings.model_configs()
    assert (main.model, stronger.model) == ("claude-haiku-5-5", "claude-sonnet-5-5")
    assert stronger.price_input_per_mtok == 7.0 and main.price_input_per_mtok is None
    settings.pipeline.strategy = "vlm"  # only a hybrid run escalates
    assert len(settings.model_configs()) == 1


def test_the_default_form_is_found_by_many_requests_at_once(
    client: TestClient, project: Path
) -> None:
    """The default profile's template is cached; requests racing to fill it never see it half
    made (a KeyError, a 500)."""
    import threading

    ctx = client.app.state.context  # type: ignore[attr-defined]
    errors: list[BaseException] = []

    def ask() -> None:
        try:
            for n in range(50):
                server_env(client).set("AGX_SOMETHING", str(n))  # a new key: the cache refills
                ctx.form()
        except BaseException as exc:
            errors.append(exc)

    threads = [threading.Thread(target=ask) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []


def test_the_suite_setting_takes_only_a_file_that_loads_as_a_suite(
    client: TestClient, project: Path
) -> None:
    """Any YAML file in the project would otherwise do, and every dataset page then fails."""
    server_env(client).set("AGX_ENV_EDIT", "1")
    for not_a_suite in ("configs/offline.yaml", "evals/golden/DataExtraction.annotations.yaml"):
        resp = client.put("/api/env/AGX_SUITE", json={"value": not_a_suite})
        assert resp.status_code == 400 and "is not an eval suite" in resp.text, not_a_suite
        assert str(project) not in resp.text  # named relative to the project, not the machine
    assert client.put("/api/env/AGX_SUITE", json={"value": "evals/smoke.yaml"}).status_code == 200
