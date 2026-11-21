from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor.config import Settings, load_settings
from agentic_extractor.vlm import VlmClient, VlmRequest, VlmResponse

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
GOLDEN = ROOT / "evals" / "golden"


@pytest.fixture(scope="session")
def small_pdf() -> Path:
    return DATA / "DataExtractionSmallForTest.pdf"


@pytest.fixture(scope="session")
def full_pdf() -> Path:
    return DATA / "DataExtraction.pdf"


@pytest.fixture(scope="session")
def small_golden() -> dict[str, Any]:
    return json.loads((GOLDEN / "DataExtractionSmallForTest.golden.json").read_text("utf-8"))


@pytest.fixture(scope="session")
def full_golden() -> dict[str, Any]:
    return json.loads((GOLDEN / "DataExtraction.golden.json").read_text("utf-8"))


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    """Offline settings with caches isolated to the test's tmp dir."""
    return load_settings(
        overrides={
            "pipeline": {"strategy": "rules"},
            "ocr": {"cache_dir": str(tmp_path / "ocr")},
            "vlm": {"cache_dir": None},
        },
        environ={},
    )


class FakeVlm(VlmClient):
    """Deterministic stand-in for a VLM provider; records every request."""

    provider = "fake"
    model = "fake-vlm-1"

    def __init__(self, responder: Callable[[VlmRequest], dict[str, Any]]) -> None:
        self.responder = responder
        self.requests: list[VlmRequest] = []

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        self.requests.append(request)
        return VlmResponse(
            self.responder(request), self.model, {"input_tokens": 100, "output_tokens": 20}
        )


@pytest.fixture
def fake_vlm_factory() -> Callable[[Callable[[VlmRequest], dict[str, Any]]], FakeVlm]:
    return FakeVlm
