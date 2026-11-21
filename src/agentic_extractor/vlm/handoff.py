"""Hand-off provider: each model request is written to a folder, and someone else answers it.

The pipeline writes ``<handoff_dir>/<key>/request.json`` plus the request's images as PNG files,
and raises :class:`VlmPending` so the run carries on without that answer (the agents already
treat a failed model call as "no answer"). Whoever stands in for the model, a person or another
agent, reads the request and writes ``answer.json`` beside it: a JSON object matching the
request's schema. The next run picks the answer up. Requests are keyed by the same fingerprint
as the response cache, so an unchanged request is never asked twice.

It exists to exercise the vision pipelines without an API key. Answers given this way are not
the API, so timings mean nothing. Token counts are estimated from what was sent and returned
(see :func:`estimate_usage`) and marked ``estimated``, so a run can still show roughly what it
would have cost through the API.
"""

from __future__ import annotations

import json
import logging
import math
import struct
from pathlib import Path
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.vlm.base import (
    VlmClient,
    VlmError,
    VlmRequest,
    VlmResponse,
    parse_json_object,
)

log = logging.getLogger(__name__)

REQUEST = "request.json"
ANSWER = "answer.json"


class VlmPending(VlmError):
    """The request was written out and has no answer yet."""


class HandoffVlm(VlmClient):
    provider = "handoff"

    def __init__(self, config: VlmConfig) -> None:
        self.model = config.model
        self.root = Path(config.handoff_dir).expanduser()

    def folder(self, request: VlmRequest) -> Path:
        return self.root / request.fingerprint(*self.cache_identity())[:16]

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        folder = self.folder(request)
        answer = folder / ANSWER
        if answer.exists():
            text = answer.read_text(encoding="utf-8")
            data = parse_json_object(text)
            log.debug("handoff answer %s", folder.name)
            return VlmResponse(data, f"handoff:{self.model}", estimate_usage(request, text))
        if not (folder / REQUEST).exists():
            write_request(folder, request, self.model)
            log.info("handoff request written to %s", folder)
        raise VlmPending(f"waiting for an answer in {folder}")


def write_request(folder: Path, request: VlmRequest, model: str = "") -> None:
    folder.mkdir(parents=True, exist_ok=True)
    images = []
    for i, image in enumerate(request.images, start=1):
        name = f"image-{i}.png"
        (folder / name).write_bytes(image.png)
        images.append({"file": name, "label": image.label})
    body = {
        "model": model,  # the model this answer stands in for
        "schema_name": request.schema_name,
        "system": request.system,
        "prompt": request.prompt,
        "images": images,
        "schema": request.schema,
    }
    (folder / REQUEST).write_text(json.dumps(body, indent=2), encoding="utf-8")


def pending(root: str | Path) -> list[dict[str, Any]]:
    """Requests under ``root`` with no answer yet, oldest first."""
    base = Path(root).expanduser()
    out = []
    for req in sorted(base.glob(f"*/{REQUEST}"), key=lambda p: p.stat().st_mtime):
        if (req.parent / ANSWER).exists():
            continue
        body = json.loads(req.read_text(encoding="utf-8"))
        out.append(
            {
                "folder": str(req.parent),
                "model": body.get("model", ""),
                "schema_name": body["schema_name"],
                "images": len(body["images"]),
            }
        )
    return out


# Approximations of the Claude tokenizer: about four characters of English or JSON per token,
# and about one token per 750 image pixels (width x height / 750, from the vision docs).
CHARS_PER_TOKEN = 4
PIXELS_PER_TOKEN = 750


def png_size(png: bytes) -> tuple[int, int]:
    """Width and height from a PNG header (0, 0 if it is not one)."""
    if png[:8] != b"\x89PNG\r\n\x1a\n" or len(png) < 24:
        return 0, 0
    width, height = struct.unpack(">II", png[16:24])
    return width, height


def estimate_usage(request: VlmRequest, answer: str) -> dict[str, int]:
    """Tokens this request and answer would roughly have used through the API.

    Input: the system prompt, task prompt and output schema as text, plus each image. Output:
    the answer. Thinking tokens are not included (they cannot be known without the API), so
    the estimate is a lower bound for models that think.
    """
    text = len(request.system) + len(request.prompt) + len(json.dumps(request.schema))
    images = sum(
        math.ceil(w * h / PIXELS_PER_TOKEN) for w, h in (png_size(i.png) for i in request.images)
    )
    return {
        "input_tokens": math.ceil(text / CHARS_PER_TOKEN) + images,
        "output_tokens": math.ceil(len(answer) / CHARS_PER_TOKEN),
        "estimated": 1,
    }
