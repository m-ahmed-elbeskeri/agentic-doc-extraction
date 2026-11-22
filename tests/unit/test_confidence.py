"""How the fixed confidences sit against the review bars: the reasons some checks must exist."""

from __future__ import annotations

from agentic_extractor.config import PipelineConfig
from agentic_extractor.core import confidence as c

DEFAULT_BAR = PipelineConfig().review_confidence_threshold  # 0.75
REVIEW_BAR = 0.9  # the review profiles' (configs/hybrid-*.yaml)


def test_a_repaired_sure_reading_stays_above_the_default_bar() -> None:
    """So a repair alone never sends a field to review: VALUE_REPAIRED must flag it."""
    assert 1.0 * c.REPAIR_CONFIDENCE_FACTOR > DEFAULT_BAR
    assert c.RECONCILED_CONFIDENCE > DEFAULT_BAR  # so NAME_RECONCILED must flag a mended name


def test_an_invalid_value_always_falls_below_the_bars() -> None:
    assert 1.0 * c.INVALID_CONFIDENCE_FACTOR < DEFAULT_BAR


def test_a_models_answer_can_clear_every_bar_but_is_never_certain() -> None:
    assert REVIEW_BAR < c.MAX_REVIEW_CONFIDENCE < 1.0


def test_the_unsure_marks_go_to_review_and_the_sure_ones_do_not() -> None:
    assert c.BOTH_TICKED_CONFIDENCE < DEFAULT_BAR
    assert c.SIGNATURE_UNSURE_CONFIDENCE < DEFAULT_BAR < c.SIGNATURE_CONFIDENCE
    assert c.BLANK_BOX_CONFIDENCE >= REVIEW_BAR and c.ATTACHMENT_CONFIDENCE >= REVIEW_BAR
    # Inferred consents are below the review profiles' bar: a person or model looks at them.
    assert DEFAULT_BAR < c.DECLARATION_CONFIDENCE < REVIEW_BAR
    # A whole-page model reading is not flagged by confidence at either bar.
    assert c.VLM_DEFAULT_CONFIDENCE >= REVIEW_BAR
