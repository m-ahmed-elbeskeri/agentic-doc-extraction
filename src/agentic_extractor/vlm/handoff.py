"""Hand-off provider: each model request is written to a folder, and someone else answers it.

The pipeline writes ``<handoff_dir>/<key>/request.json`` plus the request's images as PNG files,
and raises :class:`VlmPending` so the run carries on without that answer (the agents already
treat a failed model call as "no answer"). Whoever stands in for the model, a person or another
agent, reads the request and writes ``answer.json`` beside it: a JSON object matching the
request's schema. The next run picks the answer up. A request is kept under the question it
asks (``VlmRequest.replay_key``: who asks, the prompt template, the fields and pages shown and
what was shown of each), not its exact bytes, so an unchanged question is never asked twice and
a library update that changes a crop's pixels still finds its answer.

It exists to exercise the vision pipelines without an API key. Answers given this way are not
the API, so timings mean nothing. Token counts are estimated from what was sent and returned
(see :func:`estimate_usage`) and marked ``estimated``, so a run can still show roughly what it
would have cost through the API.
"""

from __future__ import annotations

import json
import logging
import math
import shutil
import struct
import threading
from pathlib import Path
from typing import Any

from agentic_extractor.config import VlmConfig
from agentic_extractor.errors import ConfigError
from agentic_extractor.files import write_bytes_atomic, write_text_atomic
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
# In the hand-off folder: each kept answer a run read, one key a line, so `agx handoff
# --unused` can list the kept answers no question asks any more.
USED = "answers-used.txt"
_USED_LOCK = threading.Lock()


class VlmPending(VlmError):
    """The request was written out and has no answer yet."""


class HandoffVlm(VlmClient):
    provider = "handoff"

    def __init__(self, config: VlmConfig) -> None:
        self.model = config.model
        self.root = Path(config.handoff_dir).expanduser()
        # Kept answers, read first and never written to (``vlm.handoff_answers``).
        self.kept = [Path(p).expanduser() for p in config.handoff_answers]

    def folder(self, request: VlmRequest) -> Path:
        """Where this question's request is written, and its answer read (see
        ``VlmRequest.replay``)."""
        return self.root / self.key(request)

    def key(self, request: VlmRequest) -> str:
        return request.replay_key(*self.cache_identity())[:16]

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        key = self.key(request)
        folder = self.folder(request)
        answer = next(
            (d / key / ANSWER for d in [*self.kept, self.root] if (d / key / ANSWER).exists()),
            folder / ANSWER,
        )
        if answer.exists():
            if answer.parent.parent != self.root:
                _note_used(self.root, key)
            text = answer.read_text(encoding="utf-8")
            data = parse_json_object(text)
            log.debug("handoff answer %s", folder.name)
            return VlmResponse(data, f"handoff:{self.model}", estimate_usage(request, text))
        if not (folder / REQUEST).exists():
            write_request(folder, request, self.model)
            log.info("handoff request written to %s", folder)
        raise VlmPending(f"waiting for an answer in {folder}")


def _note_used(root: Path, key: str) -> None:
    """Record that a kept answer was read (see :func:`unused_answers`)."""
    with _USED_LOCK:
        root.mkdir(parents=True, exist_ok=True)
        with (root / USED).open("a", encoding="utf-8", newline="\n") as log_file:
            log_file.write(key + "\n")


def unused_answers(root: str | Path, kept: list[str] | list[Path]) -> list[Path]:
    """The kept answers (folders under ``kept``) that no run read since the record in ``root``
    was last cleared (:func:`forget_used`): run the hand-off evals in between."""
    record = Path(root).expanduser() / USED
    used = set(record.read_text(encoding="utf-8").split()) if record.exists() else set()
    return sorted(
        answer.parent
        for folder in kept
        for answer in Path(folder).expanduser().glob(f"*/{ANSWER}")
        if answer.parent.name not in used
    )


def forget_used(root: str | Path) -> None:
    """Start the record of kept answers read afresh."""
    (Path(root).expanduser() / USED).unlink(missing_ok=True)


def write_request(folder: Path, request: VlmRequest, model: str = "") -> None:
    """Write ``request`` for someone to answer: its images, then ``request.json``, each whole
    or not at all (atomically), so a request listed as waiting is never half written."""
    folder.mkdir(parents=True, exist_ok=True)
    images = []
    for i, image in enumerate(request.images, start=1):
        name = f"image-{i}.png"
        write_bytes_atomic(folder / name, image.png)
        images.append({"file": name, "label": image.label})
    body = {
        "model": model,  # the model this answer stands in for
        "schema_name": request.schema_name,
        "system": request.system,
        "prompt": request.prompt,
        "images": images,
        "schema": request.schema,
    }
    write_text_atomic(folder / REQUEST, json.dumps(body, indent=2))


def keep_answered(root: str | Path, kept: str | Path) -> list[str]:
    """Move every answered request under ``root`` into the kept answers ``kept`` (its
    ``request.json`` and ``answer.json``; the crop images stay behind and are removed)."""
    moved = []
    for answer in sorted(Path(root).expanduser().glob(f"*/{ANSWER}")):
        source = answer.parent
        target = Path(kept).expanduser() / source.name
        target.mkdir(parents=True, exist_ok=True)
        for name in (REQUEST, ANSWER):
            if (source / name).exists():
                (target / name).write_bytes((source / name).read_bytes())
        shutil.rmtree(source)  # the crops too, and anything else left in the folder
        moved.append(source.name)
    return moved


def pending(root: str | Path) -> list[dict[str, Any]]:
    """Requests under ``root`` with no answer yet, oldest first."""
    base = Path(root).expanduser()
    out = []
    for req in sorted(base.glob(f"*/{REQUEST}"), key=lambda p: p.stat().st_mtime):
        if (req.parent / ANSWER).exists():
            continue
        try:
            body = json.loads(req.read_text(encoding="utf-8"))
            out.append(
                {
                    "folder": str(req.parent),
                    "model": body.get("model", ""),
                    "schema_name": body["schema_name"],
                    "images": len(body["images"]),
                }
            )
        except (ValueError, KeyError, TypeError) as exc:
            raise ConfigError(
                f"{req} is not a hand-off request ({type(exc).__name__}: {exc}): delete the "
                f"folder {req.parent.name} and run again to have it written afresh"
            ) from exc
    return out


def stale(waiting: list[dict[str, Any]], kept: list[str] | list[Path]) -> bool:
    """Whether a waiting request is a question the kept answers used to answer: one for the
    same model and schema as a kept request. Then the questions changed (a prompt, threshold
    or normaliser), and the kept snapshot is stale; otherwise the requests are simply new."""
    asked = set()
    for folder in kept:
        for req in Path(folder).expanduser().glob(f"*/{REQUEST}"):
            try:
                body = json.loads(req.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(body, dict):
                asked.add((body.get("model", ""), body.get("schema_name")))
    return any((w["model"], w["schema_name"]) in asked for w in waiting)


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
