"""The docs a developer reads name real code, and say nothing stale about the API token."""

from __future__ import annotations

import importlib
import re
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[2]
# What a developer reads to use or extend it: the README and the tour of the code.
README = "\n".join(
    (_ROOT / name).read_text(encoding="utf-8") for name in ("README.md", "docs/DEVELOPMENT.md")
)

# (module, attribute path) for every API the README or DEVELOPMENT.md tells a developer to use.
NAMED = [
    ("agentic_extractor.vlm", "register_provider"),
    ("agentic_extractor.vlm", "Provider"),
    ("agentic_extractor.vlm", "VlmClient.complete_json"),
    ("agentic_extractor.ocr_engines", "register"),
    ("agentic_extractor.ocr_engines", "OcrEngine.recognize"),
    ("agentic_extractor.ocr_engines", "OcrEngine.cache_identity"),
    ("agentic_extractor.core.records", "IssueCode"),
    ("agentic_extractor.core.records", "SETTLED_BY_REVIEW"),
    ("agentic_extractor.core.records", "Issue.needs_person"),
    ("agentic_extractor.core.state", "DocumentState.retract"),
    ("agentic_extractor.core.state", "DocumentState.settle_reviewed"),
    ("agentic_extractor.pipeline", "ExtractionPipeline.plan"),
    ("agentic_extractor.agents.base", "Agent.issue"),
    ("agentic_extractor.forms.aj_bell_bare_trust.rules", "PERSON_RULES"),
    ("agentic_extractor.forms.aj_bell_bare_trust.rules", "DOCUMENT_RULES"),
    ("agentic_extractor.forms", "register_form"),
    ("agentic_extractor.forms", "FormContract"),
]


@pytest.mark.parametrize(("module", "attribute"), NAMED)
def test_the_readme_names_code_that_exists(module: str, attribute: str) -> None:
    target: object = importlib.import_module(module)
    for part in attribute.split("."):
        target = getattr(target, part)
    assert attribute.rsplit(".", maxsplit=1)[-1] in README, (
        f"{attribute} is not in the README or docs/DEVELOPMENT.md"
    )


SRC = Path(__file__).resolve().parents[2] / "src" / "agentic_extractor"
_REF = re.compile(r":(?:func|class|mod|attr|meth|data):`~?(agentic_extractor(?:\.\w+)+)`")


def _resolves(dotted: str) -> bool:
    """Whether ``a.b.c`` names a module, or an attribute reached from the longest module."""
    parts = dotted.split(".")
    for cut in range(len(parts), 0, -1):
        try:
            target: object = importlib.import_module(".".join(parts[:cut]))
        except ImportError:
            continue
        for part in parts[cut:]:
            if not hasattr(target, part):
                return False
            target = getattr(target, part)
        return True
    return False


def test_docstring_cross_references_name_code_that_exists() -> None:
    pytest.importorskip("fastapi", reason="needs the server extra")
    refs = {
        (path.relative_to(SRC).as_posix(), ref)
        for path in SRC.rglob("*.py")
        if "baml_client" not in path.parts
        for ref in _REF.findall(path.read_text(encoding="utf-8"))
    }
    assert refs, "the pattern found no references at all"
    broken = sorted(f"{where}: {ref}" for where, ref in refs if not _resolves(ref))
    assert not broken, broken


# Every API route but /api/session and /api/health needs the token: no text may say otherwise.
_STALE = re.compile(
    r"(but|except|only)\s+(``|`)?(GET\s+)?/api/meta|/api/meta(``|`)?\s+(stays|is)\s+open",
    re.IGNORECASE,
)


def test_no_text_still_says_api_meta_is_open_without_the_token() -> None:
    root = SRC.parents[1]
    places = [root / "README.md", root / "Dockerfile", root / "docker-compose.yml"]
    places += [*(root / "docs").glob("*.md"), *SRC.rglob("*.py"), *(root / "tests").rglob("*.py")]
    stale = [
        f"{path.relative_to(root)}:{n}"
        for path in places
        if path.name != "test_docs.py"
        for n, text in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1)
        if _STALE.search(text)
    ]
    assert not stale, stale


# Normaliser examples the docs quote, as (kind, written, what the docs say it becomes).
DOCUMENTED = [
    ("email", "jose@example.org", "jose@example.org"),
    ("email", "j.doe@gmai1.com", "j.doe@gmail.com"),
]


@pytest.mark.parametrize(("kind", "written", "becomes"), DOCUMENTED)
def test_the_normaliser_examples_in_the_docs_are_what_the_code_does(
    kind: str, written: str, becomes: str
) -> None:
    from agentic_extractor.config import NormalizationConfig
    from agentic_extractor.reading.normalize import normalize

    docs = README + (_ROOT / "docs" / "DEVELOPMENT.md").read_text(encoding="utf-8")
    assert f"`{written}`" in docs, f"{written!r} is no longer quoted in the docs: update DOCUMENTED"
    assert normalize(kind, written, NormalizationConfig()).value == becomes


@pytest.mark.parametrize(
    ("profile", "run"),
    [("offline.yaml", "offline"), ("offline-crosscheck.yaml", "offline-crosscheck")],
)
def test_the_readme_gives_the_offline_figures_the_kept_run_measured(profile: str, run: str) -> None:
    """The README's Results table, for the offline routes (deterministic, so one kept run is
    their figure): F1, silent errors and the share of fields not flagged on the scan."""
    import json

    lines = (_ROOT / "README.md").read_text(encoding="utf-8").splitlines()
    header = next(line for line in lines if line.startswith("| Route |"))
    columns = [c.strip() for c in header.strip("|").split("|")]

    def column(prefix: str) -> int:
        return next(i for i, name in enumerate(columns) if name.startswith(prefix))

    [row] = [line for line in lines if line.startswith("|") and f"(`{profile}`)" in line]
    cells = [c.strip().replace("*", "") for c in row.strip("|").split("|")]
    results = json.loads(
        (_ROOT / "evals" / "reports" / run / "eval_results.json").read_text(encoding="utf-8")
    )
    [scan] = [c for c in results["cases"] if c["id"] == "full-scanned-form"]
    assert cells[column("F1")] == f"{scan['metrics']['f1']:.3f}"
    silent = re.match(r"\d+", cells[column("Silent errors")])
    assert silent and int(silent.group()) == scan["review_quality"]["silent_errors"]
    shown = re.fullmatch(r"(\d+)%", cells[column("Fields not flagged")])
    rate = 100 * scan["ops"]["review"]["not_flagged_rate"]
    assert shown and abs(int(shown.group(1)) - rate) <= 0.5  # rounded to a whole percent
