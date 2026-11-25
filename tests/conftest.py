from __future__ import annotations

import json
import logging
import os
import shutil
import sys
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from agentic_extractor.config import Settings
from agentic_extractor.core.records import BBox, FieldCandidate, Kind, Page
from agentic_extractor.core.state import DocumentState
from agentic_extractor.forms import form_contract, load_template
from agentic_extractor.loading import load_settings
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
    golden: dict[str, Any] = json.loads(
        (GOLDEN / "DataExtractionSmallForTest.golden.json").read_text("utf-8")
    )
    return golden


@pytest.fixture(scope="session")
def full_golden() -> dict[str, Any]:
    golden: dict[str, Any] = json.loads((GOLDEN / "DataExtraction.golden.json").read_text("utf-8"))
    return golden


@pytest.fixture(autouse=True)
def _logging_restored() -> Iterator[None]:
    """The CLI replaces the root logger's handlers (``basicConfig(force=True)``) with one on
    the stderr pytest captures and later closes: put the originals back after each test."""
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    yield
    for handler in root.handlers:
        if handler not in handlers:
            handler.close()
    root.handlers[:] = handlers
    root.setLevel(level)


@pytest.fixture(autouse=True)
def _environ_restored() -> Iterator[None]:
    """Each test leaves os.environ as it found it, so no test sees another's: the CLI loads a
    .env into it, and a provider key set on the Settings page is passed on to it (the SDKs read
    it there). The server's own variables live in its EnvStore, not here."""
    saved = dict(os.environ)
    yield
    os.environ.clear()
    os.environ.update(saved)


@pytest.fixture(autouse=True)
def _no_developer_dotenv(monkeypatch: pytest.MonkeyPatch) -> None:
    """The CLI loads the project's own ``.env``: a developer's API keys there must not reach the
    tests (a test of a missing key would find one, a recorded contract would show its last
    four characters). Other ``.env`` files, a test's own, are still read."""
    from agentic_extractor import cli
    from agentic_extractor.environment import load_dotenv as real

    mine = (ROOT / ".env").resolve()
    monkeypatch.setattr(
        cli, "load_dotenv", lambda path: [] if Path(path).resolve() == mine else real(path)
    )
    for name in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(autouse=True)
def _no_api_token(monkeypatch: pytest.MonkeyPatch) -> None:
    """A developer's AGX_API_TOKEN must not make the server tests' writes 401, and the test
    client's host name (``testserver``) is answered."""
    monkeypatch.delenv("AGX_API_TOKEN", raising=False)
    monkeypatch.setenv("AGX_ALLOWED_HOSTS", "testserver")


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


def make_state(
    values: Mapping[str, tuple[Any, Kind]] | None = None,
    *,
    conf: float = 0.95,
    settings: Settings | None = None,
    pages: int = 0,
    boxes: Mapping[str, BBox] | None = None,
    source: str = "test",
) -> DocumentState:
    """A blackboard as the agents before the one under test would have left it, without a PDF.

    ``values`` maps output paths to ``(value, normaliser kind)``. Every template section counts
    as found. ``pages`` adds that many blank white page images (for agents that crop), and a
    path in ``boxes`` gets that bounding box on page 1, as if the rules extractor had read it.
    """
    template = load_template("aj_bell_bare_trust")
    state = DocumentState(
        Path("x.pdf"), settings or Settings(), template, form_contract(template.id)
    )
    state.sections_found = [s.key for s in state.template.sections]
    state.pages = [
        Page(number=n, image=np.full((400, 300, 3), 255, dtype=np.uint8))
        for n in range(1, pages + 1)
    ]
    boxes = boxes or {}
    for path, (value, kind) in (values or {}).items():
        box = boxes.get(path)
        state.candidates[path] = FieldCandidate(
            path, value, conf, source, kind=kind, page=1 if box else None, bbox=box
        )
    return state


def issue_codes(state: DocumentState) -> dict[str, set[str | None]]:
    """``{code: {paths}}`` of the issues on the blackboard."""
    out: dict[str, set[str | None]] = {}
    for issue in state.issues:
        out.setdefault(issue.code, set()).add(issue.path)
    return out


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


# What a server test may change is copied into its project; what none writes is linked, so a
# test's project costs a few dozen small files, not ~20 MB. The kept OCR results and hand-off
# answers are only ever read: each folder is one link to the repository's (a junction on
# Windows), not hundreds of file links. The held-out PDFs' folder gets files of its own, as a
# test adds a PDF to it.
_LINKED_FOLDERS = ("evals/ocr", "evals/handoff")
_LINKED = ("data/heldout",)


def _link_or_copy(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(source, target)
    except OSError:  # another drive, or a file system without hard links
        shutil.copy2(source, target)


def _link_folder(source: Path, target: Path) -> None:
    """``target`` as a link to the folder ``source``; its files one by one where no folder
    link can be made."""
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        if sys.platform == "win32":  # the check mypy follows: elsewhere it skips this branch
            import _winapi

            _winapi.CreateJunction(str(source), str(target))  # no privilege needed
        else:
            target.symlink_to(source, target_is_directory=True)
    except OSError:
        for file in source.rglob("*"):
            if file.is_file():
                _link_or_copy(file, target / file.relative_to(source))


@pytest.fixture
def project(tmp_path: Path) -> Path:
    """A throwaway project (configs, datasets, PDFs) so a test's writes never touch the repo."""
    shutil.copytree(ROOT / "configs", tmp_path / "configs")
    skip = shutil.ignore_patterns("reports", "ocr", "handoff", "live")
    shutil.copytree(ROOT / "evals", tmp_path / "evals", ignore=skip)
    for folder in _LINKED_FOLDERS:
        _link_folder(ROOT / folder, tmp_path / folder)
    for folder in _LINKED:
        for source in (ROOT / folder).rglob("*"):
            if source.is_file():
                _link_or_copy(source, tmp_path / source.relative_to(ROOT))
    _link_or_copy(ROOT / "data" / "DataExtraction.pdf", tmp_path / "data" / "DataExtraction.pdf")
    shutil.copy(DATA / "DataExtractionSmallForTest.pdf", tmp_path / "data")
    # The baselines carry no date of their own, so they are dated by their files. One time
    # for all, as a fresh clone gives them, so the runs list is in the same order everywhere.
    for baseline in (tmp_path / "evals" / "baselines").glob("*.json"):
        os.utime(baseline, (1_700_000_000, 1_700_000_000))
    return tmp_path
