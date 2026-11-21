"""The README's "Change it" guide names real code: each name it points developers to exists."""

from __future__ import annotations

import importlib
import re
from pathlib import Path

import pytest

README = (Path(__file__).resolve().parents[2] / "README.md").read_text(encoding="utf-8")

# (module, attribute path) for every API the README tells a developer to use or extend.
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
        f"{attribute} is no longer in the README"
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
    refs = {
        (path.relative_to(SRC).as_posix(), ref)
        for path in SRC.rglob("*.py")
        if "baml_client" not in path.parts
        for ref in _REF.findall(path.read_text(encoding="utf-8"))
    }
    assert refs, "the pattern found no references at all"
    broken = sorted(f"{where}: {ref}" for where, ref in refs if not _resolves(ref))
    assert not broken, broken


# How the API token used to work (/api/meta was open): text saying so is now wrong.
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
