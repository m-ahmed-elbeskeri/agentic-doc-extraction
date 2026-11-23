"""How the fixed confidences sit against the review bar: the reasons some checks must exist."""

from __future__ import annotations

from agentic_extractor.config import PipelineConfig
from agentic_extractor.core import confidence as c

BAR = PipelineConfig().review_confidence_threshold  # 0.9, the review profiles' too
LOWER_BAR = 0.75  # what a profile may still set (the default before experiment 10's finding)


def test_the_default_bar_is_the_review_profiles() -> None:
    assert BAR == 0.9


def test_a_repaired_reading_falls_below_the_bar_but_not_below_a_lower_one() -> None:
    """At 0.9 a repair is doubted by its confidence alone; at a lower bar it is not, which is
    why VALUE_REPAIRED and NAME_RECONCILED flag repaired identity values whatever the bar."""
    assert 1.0 * c.REPAIR_CONFIDENCE_FACTOR < BAR
    assert 1.0 * c.REPAIR_CONFIDENCE_FACTOR > LOWER_BAR
    assert LOWER_BAR < c.RECONCILED_CONFIDENCE < BAR


def test_an_invalid_value_always_falls_below_the_bars() -> None:
    assert 1.0 * c.INVALID_CONFIDENCE_FACTOR < LOWER_BAR


def test_a_models_answer_can_clear_the_bar_but_is_never_certain() -> None:
    assert BAR < c.MAX_REVIEW_CONFIDENCE < 1.0


def test_the_unsure_marks_go_to_review_and_the_sure_ones_do_not() -> None:
    assert c.BOTH_TICKED_CONFIDENCE < LOWER_BAR
    assert c.SIGNATURE_UNSURE_CONFIDENCE < LOWER_BAR < BAR <= c.SIGNATURE_CONFIDENCE
    assert c.BLANK_BOX_CONFIDENCE >= BAR and c.ATTACHMENT_CONFIDENCE >= BAR
    # Inferred consents are below the bar: a person or a model looks at them.
    assert LOWER_BAR < c.DECLARATION_CONFIDENCE < BAR
    # A whole-page model reading is not flagged by confidence.
    assert c.VLM_DEFAULT_CONFIDENCE >= BAR
