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


def test_a_request_that_fails_to_be_written_is_not_left_half_written(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Written atomically: a failure while writing request.json leaves none (nothing listed as
    waiting that someone would answer from a truncated file) and no temporary file."""
    from agentic_extractor.vlm.handoff import write_request

    real = Path.replace

    def refuse(self: Path, target: str | Path) -> Path:
        if Path(target).name == "request.json":
            raise OSError("disk full")
        return real(self, target)

    monkeypatch.setattr(Path, "replace", refuse)
    with pytest.raises(OSError, match="disk full"):
        write_request(tmp_path / "q", _request(), "m")
    assert pending(tmp_path) == []
    assert sorted(p.name for p in (tmp_path / "q").iterdir()) == ["image-1.png"]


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


def test_a_recorded_answer_is_found_by_the_question_not_its_bytes(tmp_path: Path) -> None:
    """A library update that changes a crop's pixels, or a reworded issue message, still
    replays the answer; another field, another asker or another template does not."""

    def ask(png: bytes, why: str, replay: tuple[object, ...]) -> VlmRequest:
        image = VlmImage(png, "Crop 1 - field `donor_details.surname`:")
        return VlmRequest("system", f"1. surname - flagged: {why}", (image,), {}, "review", replay)

    question = ("review", "template-1", (("donor_details.surname", 2),))
    client = HandoffVlm(VlmConfig(provider="handoff", handoff_dir=str(tmp_path), model="m"))
    first = client.folder(ask(b"\x89PNG one", "LOW_CONFIDENCE: 0.76 < 0.90", question))
    assert client.folder(ask(b"\x89PNG two", "LOW_CONFIDENCE: 0.761 below 0.9", question)) == first
    for other in (
        ("escalation", "template-1", (("donor_details.surname", 2),)),
        ("review", "template-2", (("donor_details.surname", 2),)),
        ("review", "template-1", (("donor_details.forenames", 2),)),
    ):
        assert client.folder(ask(b"\x89PNG one", "same", other)) != first
    # A request that declares no question is keyed by everything it sends.
    assert client.folder(ask(b"\x89PNG one", "a", ())) != client.folder(
        ask(b"\x89PNG two", "a", ())
    )


def test_kept_answers_are_read_but_new_requests_go_to_the_working_folder(tmp_path: Path) -> None:
    """A fresh clone replays the published answers without writing into them; a question they
    do not answer is written to the (git-ignored) working folder, then kept once answered."""
    from agentic_extractor.vlm.handoff import keep_answered

    kept, work = tmp_path / "kept", tmp_path / "work"
    config = VlmConfig(
        provider="handoff", model="m", handoff_dir=str(work), handoff_answers=[str(kept)]
    )
    client = HandoffVlm(config)
    asked = VlmRequest("s", "p", (), {"type": "object"}, "review", ("review", "t", ()))
    other = VlmRequest("s", "p", (), {"type": "object"}, "review", ("review", "t", ("x",)))
    (kept / client.key(asked)).mkdir(parents=True)
    (kept / client.key(asked) / "answer.json").write_text('{"reviews": []}', encoding="utf-8")
    assert client.complete_json(asked).data == {"reviews": []}
    with pytest.raises(VlmPending):
        client.complete_json(other)
    assert (work / client.key(other) / "request.json").exists()
    assert not (kept / client.key(other)).exists()  # the kept answers are never written

    (work / client.key(other) / "answer.json").write_text('{"reviews": []}', encoding="utf-8")
    assert keep_answered(work, kept) == [client.key(other)]
    assert (kept / client.key(other) / "answer.json").exists()
    assert not [p for p in work.iterdir() if p.is_dir()]  # no request left waiting


def test_a_damaged_request_file_is_named_not_a_crash(tmp_path: Path) -> None:
    from agentic_extractor.errors import ConfigError
    from agentic_extractor.vlm.handoff import pending

    (tmp_path / "abc123").mkdir()
    (tmp_path / "abc123" / "request.json").write_text('{"model": "x"}', encoding="utf-8")
    with pytest.raises(ConfigError, match="abc123"):
        pending(tmp_path)


def test_kept_answers_no_run_reads_are_listed_as_unused(tmp_path: Path) -> None:
    from agentic_extractor.vlm.handoff import forget_used, unused_answers

    kept, work = tmp_path / "kept", tmp_path / "work"
    config = VlmConfig(
        provider="handoff", model="m", handoff_dir=str(work), handoff_answers=[str(kept)]
    )
    client = HandoffVlm(config)
    asked = VlmRequest("s", "p", (), {"type": "object"}, "review", ("review", "t", ()))
    for key in (client.key(asked), "0123456789abcdef"):  # the second: no question asks it
        (kept / key).mkdir(parents=True)
        (kept / key / "answer.json").write_text('{"reviews": []}', encoding="utf-8")
    assert len(unused_answers(work, [kept])) == 2  # nothing read yet
    client.complete_json(asked)
    assert unused_answers(work, [kept]) == [kept / "0123456789abcdef"]
    forget_used(work)
    assert len(unused_answers(work, [kept])) == 2


def test_agx_handoff_unused_lists_them_and_check_fails(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    from agentic_extractor.cli import main

    kept, work = tmp_path / "kept", tmp_path / "work"
    (kept / "0123456789abcdef").mkdir(parents=True)
    (kept / "0123456789abcdef" / "answer.json").write_text("{}", encoding="utf-8")
    common = [
        "--set", "vlm.provider=handoff", "--set", f"vlm.handoff_dir={work}",
        "--set", f"vlm.handoff_answers=[{json.dumps(str(kept))}]",
    ]  # fmt: skip
    assert main(["handoff", "--unused", *common]) == 0
    assert "0123456789abcdef" in capsys.readouterr().out
    assert main(["handoff", "--unused", "--check", *common]) == 1
    assert main(["handoff", "--forget-used", *common]) == 0
