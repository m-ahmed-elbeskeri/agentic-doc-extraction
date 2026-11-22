"""Fields derived from other evidence (``rule:`` in the template), and how they are checked."""

from __future__ import annotations

from pathlib import Path

import pytest

from agentic_extractor.agents.validator import ValidationAgent
from agentic_extractor.core.confidence import DECLARATION_CONFIDENCE
from agentic_extractor.core.records import BBox, FieldCandidate, IssueCode, TextLine, TextSource
from agentic_extractor.core.state import DocumentState
from agentic_extractor.core.template import FieldSpec
from agentic_extractor.reading.derived_rules import (
    attachment_present,
    declaration_completed,
)
from tests.conftest import make_state

CONSENT = "data_privacy_statement.identity_verification_consent"
PROOF = "trust_registration_details.proof_of_registration_attached"


def _line(text: str, page: int = 1) -> TextLine:
    return TextLine(text, BBox(0.1, 0.1, 0.9, 0.12), 0.99, page, TextSource.OCR)


def _spec(state: DocumentState, path: str) -> FieldSpec:
    return next(f for f in state.template.fields if f.primary_path == path)


def test_a_declaration_is_completed_when_its_wording_is_there_and_a_trustee_signed() -> None:
    state = make_state({"data_privacy_statement.trustee_signatures[0].name": ("Jane Doe", "name")})
    spec = _spec(state, CONSENT)
    state.pages[:] = make_state(pages=1).pages
    state.pages[0].lines.append(_line("We will check your identity using credit agencies"))
    derived = declaration_completed(spec, state)
    assert derived is not None and derived.value is True
    assert derived.confidence == DECLARATION_CONFIDENCE
    assert "a signature block was completed" in derived.note

    unsigned = make_state(pages=1)
    unsigned.pages[0].lines.append(_line("We will check your identity"))
    assert (found := declaration_completed(spec, unsigned)) is not None and found.value is False
    assert declaration_completed(spec, make_state(pages=1)) is None  # no wording: nothing said


def test_an_attachment_is_present_when_an_extra_page_mentions_it() -> None:
    state = make_state(pages=2)
    spec = _spec(state, PROOF)
    state.form_pages = {1}
    state.pages[1].lines.append(_line("Trust Registration Service - proof of registration", 2))
    assert attachment_present(spec, state).value is True
    state.pages[1].lines.clear()
    derived = attachment_present(spec, state)
    assert derived.value is False and derived.note.startswith("1 non-form page(s)")


def test_a_derived_value_goes_to_a_person_not_to_a_model_it_cannot_be_shown_to() -> None:
    """No crop exists for an inferred consent: one warning for a person, not a review that
    can never happen (and then a NOT_REVIEWED on top)."""
    state = make_state(conf=DECLARATION_CONFIDENCE)
    state.settings.pipeline.review_confidence_threshold = 0.9
    state.candidates[CONSENT] = FieldCandidate(CONSENT, True, DECLARATION_CONFIDENCE, "rules")
    state.candidates[CONSENT].notes.append("inferred: declaration wording present")
    ValidationAgent()(state)
    low = [i for i in state.issues if i.path == CONSENT and i.code == IssueCode.LOW_CONFIDENCE]
    assert len(low) == 1 and low[0].needs_person and not low[0].reviewable
    assert "inferred" in low[0].message and CONSENT not in state.review.queue


def test_an_unknown_rule_is_refused_when_the_template_loads(tmp_path: Path) -> None:
    """A misspelt ``rule:`` fails at load (one line from the CLI), not halfway through a run."""
    import yaml

    from agentic_extractor.forms import form_contract, load_template
    from agentic_extractor.loading import ConfigError

    bundled = form_contract("aj_bell_bare_trust").template_resource
    assert bundled is not None
    layout = yaml.safe_load(bundled.read_text(encoding="utf-8"))
    derived = next(f for f in layout["fields"] if f.get("kind") == "derived")
    derived["rule"] = "attachment_presnet"
    broken = tmp_path / "broken.yaml"
    broken.write_text(yaml.safe_dump(layout), encoding="utf-8")
    with pytest.raises(ConfigError, match="unknown derived rule 'attachment_presnet'"):
        load_template(str(broken))
