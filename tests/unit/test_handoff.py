"""The hand-off provider writes requests out and reads answers back."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from agentic_extractor.config import VlmConfig
from agentic_extractor.vlm import create_vlm_client, credentials_available
from agentic_extractor.vlm.base import VlmImage, VlmRequest
from agentic_extractor.vlm.handoff import HandoffVlm, VlmPending, pending


def _request() -> VlmRequest:
    return VlmRequest(
        "system",
        "read it",
        (VlmImage(b"\x89PNG fake", "Page 1:"),),
        {"type": "object", "properties": {"x": {"type": "string"}}},
        "extract_x",
    )


def test_request_written_then_answer_read(tmp_path: Path) -> None:
    client = HandoffVlm(VlmConfig(provider="handoff", handoff_dir=str(tmp_path), model="m"))
    with pytest.raises(VlmPending):
        client.complete_json(_request())
    [item] = pending(tmp_path)
    folder = Path(item["folder"])
    body = json.loads((folder / "request.json").read_text(encoding="utf-8"))
    assert body["schema_name"] == "extract_x" and body["images"][0]["label"] == "Page 1:"
    assert (folder / "image-1.png").read_bytes() == b"\x89PNG fake"

    # Asking again does not rewrite the request; answering it unblocks the call.
    with pytest.raises(VlmPending):
        client.complete_json(_request())
    (folder / "answer.json").write_text('```json\n{"x": "hello"}\n```', encoding="utf-8")
    response = client.complete_json(_request())
    assert response.data == {"x": "hello"} and response.model == "handoff:m"
    assert pending(tmp_path) == []


def test_handoff_needs_no_credentials(tmp_path: Path) -> None:
    config = VlmConfig(provider="handoff", handoff_dir=str(tmp_path))
    assert credentials_available(config)
    assert create_vlm_client(config).provider == "handoff"


def test_estimated_usage_counts_images_and_text() -> None:
    import struct
    import zlib

    from agentic_extractor.vlm.handoff import estimate_usage, png_size

    def png(w: int, h: int) -> bytes:
        ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
        return (
            b"\x89PNG\r\n\x1a\n"
            + struct.pack(">I", 13)
            + b"IHDR"
            + ihdr
            + struct.pack(">I", zlib.crc32(b"IHDR" + ihdr))
        )

    assert png_size(png(1109, 1568)) == (1109, 1568)
    request = VlmRequest("s" * 400, "p" * 400, (VlmImage(png(750, 100), "x"),), {}, "x")
    usage = estimate_usage(request, "a" * 80)
    # 802 characters of text (the schema serialises as "{}") and 750 x 100 pixels.
    assert usage == {"input_tokens": 201 + 100, "output_tokens": 20, "estimated": 1}
