"""The server tests' client: the app over a throwaway project (``project``)."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from agentic_extractor.server import create_app


@pytest.fixture
def client(project: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("AGX__OCR__CACHE_DIR", str(project / ".cache" / "ocr"))
    monkeypatch.setenv("AGX__VLM__CACHE_DIR", "")
    # A developer's own folder variables must not reach the variables the app takes in.
    for name in (
        "AGX_DATA_DIR",
        "AGX_SUITE",
        "AGX_CONFIGS_DIR",
        "AGX_REPORTS_DIR",
        "AGX__VLM__HANDOFF_DIR",
    ):
        monkeypatch.delenv(name, raising=False)
    with TestClient(create_app(project)) as running:
        yield running
