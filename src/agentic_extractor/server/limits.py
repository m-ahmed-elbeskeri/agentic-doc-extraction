"""The server's limits, read once from the environment when the app is created.

========================  =======  ============================================================
Variable                  Default  Limits
========================  =======  ============================================================
``AGX_MAX_UPLOAD_MB``     50       an upload's size; a larger request body is refused (413)
                                   from its ``Content-Length`` before it is read
``AGX_MAX_PAGES``         50       a PDF's pages (413)
``AGX_MAX_IMAGE_MB``      2048     the page images a run holds: pages x ``ocr.dpi`` (413)
``AGX_UPLOAD_KEEP_DAYS``  7        how long uploads are kept, so their pages can be shown again
``AGX_JOB_WORKERS``       2        jobs that run at once
``AGX_JOB_QUEUE``         50       jobs that may wait; past that, 429
``AGX_REPORTS_KEEP``      100      the eval runs the web app keeps; the oldest are deleted after
                                   a run (``agx eval`` runs and the baselines never are)
``AGX_SESSION_HOURS``     12       how long a session cookie opens the API (with AGX_API_TOKEN)
``AGX_PAGE_CACHE_MB``     64       rendered page images kept in memory to be shown again
========================  =======  ============================================================

A value that is not a number, or not above zero, stops the server at start-up with a message
that names the variable, rather than failing request by request.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, fields

from starlette.types import ASGIApp, Receive, Scope, Send

from agentic_extractor.config import ConfigError

# The multipart framing and form fields around an upload: a body this much over the file
# limit is still let through, and the file itself is checked after it is read.
BODY_MARGIN = 2**20


@dataclass(frozen=True)
class Limits:
    max_upload_mb: int = 50
    max_pages: int = 50
    max_image_mb: int = 2048
    upload_keep_days: float = 7.0
    job_workers: int = 2
    job_queue: int = 50
    reports_keep: int = 100
    session_hours: float = 12.0
    page_cache_mb: int = 64

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> Limits:
        """The limits from ``AGX_<NAME>`` variables; :class:`ConfigError` naming a bad one."""
        environ = os.environ if environ is None else environ
        values: dict[str, int | float] = {}
        for spec in fields(cls):
            name = f"AGX_{spec.name.upper()}"
            raw = environ.get(name, "").strip()
            if not raw:
                continue
            kind = float if spec.type in (float, "float") else int
            try:
                value = kind(raw)
            except ValueError:
                raise ConfigError(f"{name}={raw!r}: expected a {kind.__name__}") from None
            if value <= 0:
                raise ConfigError(f"{name}={raw!r}: must be above zero")
            values[spec.name] = value
        return cls(**values)  # type: ignore[arg-type]

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 2**20


def image_mb(page_sizes: list[tuple[float, float]], dpi: int) -> float:
    """What a run's page images take, in MB: every page rendered at ``dpi`` as 8-bit RGB (the
    OCR agent keeps them all for the run; page sizes in points)."""
    scale = dpi / 72
    return sum(w * scale * h * scale * 3 for w, h in page_sizes) / 2**20


class BodyLimit:
    """ASGI middleware: refuse a request whose ``Content-Length`` is over the upload limit
    (plus :data:`BODY_MARGIN`) with 413, before its body is read. A chunked body has no length
    and is checked after it is read (``routes/extract.py``); a reverse proxy in front should
    set its own limit too (nginx ``client_max_body_size``)."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes + BODY_MARGIN

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            length = dict(scope["headers"]).get(b"content-length")
            if length is not None and length.isdigit() and int(length) > self.max_bytes:
                body = b'{"detail": "the request is over the upload limit (AGX_MAX_UPLOAD_MB)"}'
                await send(
                    {
                        "type": "http.response.start",
                        "status": 413,
                        "headers": [
                            (b"content-type", b"application/json"),
                            (b"content-length", str(len(body)).encode()),
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)
