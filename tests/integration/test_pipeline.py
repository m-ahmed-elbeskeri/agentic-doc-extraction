"""End-to-end pipeline runs on the provided PDFs."""

from __future__ import annotations

from typing import Any

import pytest

from agentic_extractor import ExtractionPipeline, load_settings
from agentic_extractor.config import Settings
from agentic_extractor.evaluation import compare_documents
from agentic_extractor.schema import validate_document
from agentic_extractor.vlm import VlmError, VlmRequest


def test_digital_pdf_matches_golden_exactly(
    settings: Settings, small_pdf: Any, small_golden: Any
) -> None:
    result = ExtractionPipeline(settings).run(small_pdf)
    assert result.document == small_golden
    assert validate_document(result.document) == []
    codes = {i["code"] for i in result.issues}
    assert "NAME_ORDER_SUSPECTED" in codes  # trustee wrote forename in the surname box


def test_report_has_provenance_and_trace(settings: Settings, small_pdf: Any) -> None:
    report = ExtractionPipeline(settings).run(small_pdf).report()
    assert report["strategy"] == "rules"
    senders = [m["sender"] for m in report["agent_trace"]]
    assert senders[:3] == ["orchestrator", "ocr", "layout"]
    assert {"rules_extractor", "normalizer", "validation", "synthesizer"} <= set(senders)
    field = next(f for f in report["fields"] if f["path"] == "donor_details.surname")
    assert field["page"] == 1 and field["bbox"] and field["source"] == "rules_extractor"


def test_hybrid_review_loop_uses_vlm_only_for_flagged_fields(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    # Text-layer values have confidence 1.0; only the pixel-read tick box (0.97) falls under
    # this threshold, so exactly one field is "doubtful" and goes to the reviewer.
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99
    seen: list[str] = []

    def responder(request: VlmRequest) -> dict[str, Any]:
        paths = request.schema["properties"]["reviews"]["items"]["properties"]["path"]["enum"]
        seen.extend(paths)
        return {
            "reviews": [
                {
                    "path": "donor_details.deceased",
                    "value": "true",
                    "confidence": 0.9,
                    "reason": "a faint tick is visible",
                },
            ]
        }

    fake = fake_vlm_factory(responder)
    result = ExtractionPipeline(settings, vlm_client=fake).run(small_pdf)
    assert seen == ["donor_details.deceased"]  # only flagged fields are sent
    assert len(fake.requests) == 1  # one batched request with one crop per field
    assert all(img.png.startswith(b"\x89PNG") for img in fake.requests[0].images)
    assert result.document["donor_details"]["deceased"] is True  # "true" normalised to bool
    cand = result.state.candidates["donor_details.deceased"]
    assert cand.source.startswith("vlm_reviewer") and "review changed" in cand.notes[-1]
    assert result.state.usage["vlm_reviewer"]["requests"] == 1


def test_vlm_strategy_fans_out_one_request_per_section(
    settings: Settings, small_pdf: Any, small_golden: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "vlm"

    def responder(request: VlmRequest) -> dict[str, Any]:
        key = request.schema["required"][0]
        return {key: small_golden.get(key)}

    fake = fake_vlm_factory(responder)
    result = ExtractionPipeline(settings, vlm_client=fake).run(small_pdf)
    keys = sorted(r.schema["required"][0] for r in fake.requests)
    assert keys == ["donor_details", "trustee_details"]  # only sections present in the PDF
    assert compare_documents(small_golden, result.document).f1 == 1.0


def test_auto_strategy_falls_back_to_rules_without_credentials(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr("pathlib.Path.home", lambda: tmp_path)
    settings = load_settings(overrides={"pipeline": {"strategy": "auto"}}, environ={})
    assert ExtractionPipeline(settings).resolve_strategy() == "rules"


def test_missing_file_raises(settings: Settings, tmp_path: Any) -> None:
    with pytest.raises(FileNotFoundError):
        ExtractionPipeline(settings).run(tmp_path / "nope.pdf")


@pytest.mark.slow
def test_scanned_pdf_meets_rules_quality_gate(full_pdf: Any, full_golden: Any) -> None:
    settings = load_settings(overrides={"pipeline": {"strategy": "rules"}}, environ={})
    result = ExtractionPipeline(settings).run(full_pdf)
    score = compare_documents(full_golden, result.document)
    assert score.f1 >= 0.80, score.metrics()
    # The tricky, pixel-level answers must be right.
    doc = result.document
    assert doc["donor_details"]["title"] == "Mr"
    assert doc["trustee_details"][0]["title"] == "Miss"
    assert doc["beneficiary_details"]["title"] == "Ms"
    assert doc["donor_details"]["deceased"] is False
    assert doc["trustee_details"][0]["existing_aj_bell_account"] is True
    assert doc["data_privacy_statement"]["communication_preference_consent"] is False
    assert "signature" not in doc["data_privacy_statement"]["trustee_signatures"][0]


def _review(value: str, confidence: float) -> Any:
    def responder(request: VlmRequest) -> dict[str, Any]:
        paths = request.schema["properties"]["reviews"]["items"]["properties"]["path"]["enum"]
        return {
            "reviews": [
                {"path": p, "value": value, "confidence": confidence, "reason": "seen"}
                for p in paths
            ]
        }

    return responder


def test_review_cascade_escalates_only_doubtful_answers(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    """A cheap reviewer passes its unsure answers to the escalation agent, whose answer stands
    and is priced at the stronger model's rates."""
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99  # one flagged field: the tick box
    settings.vlm.escalate_model = "strong-vlm"
    settings.vlm.escalate_below = 0.8
    settings.vlm.price_input_per_mtok = settings.vlm.price_output_per_mtok = 1.0
    settings.vlm.escalate_price_input_per_mtok = settings.vlm.escalate_price_output_per_mtok = 10.0
    cheap = fake_vlm_factory(_review("false", 0.5))  # unsure, and wrong
    strong = fake_vlm_factory(_review("true", 0.95))
    strong.model = "strong-vlm"
    result = ExtractionPipeline(settings, vlm_client=cheap, escalation_client=strong).run(small_pdf)
    assert len(cheap.requests) == 1 and len(strong.requests) == 1
    assert len(strong.requests[0].images) == 1  # only the doubtful crop goes up
    assert result.document["donor_details"]["deceased"] is True
    cand = result.state.candidates["donor_details.deceased"]
    assert cand.source == "vlm_escalation:strong-vlm"
    trace = [(m.sender, m.recipient, m.kind) for m in result.state.messages]
    assert ("vlm_reviewer", "vlm_escalation", "escalate") in trace
    usd = result.report()["metrics"]["cost"]["usd"]
    assert usd == round((100 + 20) * 1.0 / 1e6 + (100 + 20) * 10.0 / 1e6, 4)


def test_review_cascade_skips_confident_answers_and_survives_failure(
    settings: Settings, small_pdf: Any, fake_vlm_factory: Any
) -> None:
    settings.pipeline.strategy = "hybrid"
    settings.pipeline.review_confidence_threshold = 0.99
    settings.vlm.escalate_model = "strong-vlm"
    settings.vlm.escalate_below = 0.8

    confident = fake_vlm_factory(_review("true", 0.9))
    unused = fake_vlm_factory(_review("false", 0.99))
    ExtractionPipeline(settings, vlm_client=confident, escalation_client=unused).run(small_pdf)
    assert unused.requests == []  # nothing below 0.8, so no second opinion

    def broken(request: VlmRequest) -> dict[str, Any]:
        raise VlmError("escalation model unavailable")

    unsure = fake_vlm_factory(_review("true", 0.5))
    result = ExtractionPipeline(
        settings, vlm_client=unsure, escalation_client=fake_vlm_factory(broken)
    ).run(small_pdf)
    assert result.document["donor_details"]["deceased"] is True  # the reviewer's answer stands
    assert "VLM_ESCALATION_FAILED" in {i["code"] for i in result.issues}
