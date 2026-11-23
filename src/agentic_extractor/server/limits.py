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
``AGX_JOBS_KEEP``         200      finished jobs kept, and as many Playground runs (their pages
                                   and save-as-case live as long as the job's result)
``AGX_JOBS_KEEP_MB``      256      the finished jobs' results kept in memory (as JSON); past
                                   it the oldest are forgotten first (an eval's run folder keeps
                                   its results on disk)
``AGX_REPORTS_KEEP``      100      the eval runs the web app keeps; the oldest are deleted after
                                   a run (``agx eval`` runs and the baselines never are)
``AGX_SESSION_HOURS``     12       how long a session cookie opens the API (with AGX_API_TOKEN)
``AGX_PAGE_CACHE_MB``     64       rendered page images kept in memory to be shown again
``AGX_PAGE_RENDERS``      4        page images rendered at once (more wait, up to 30 s, then 503)
========================  =======  ============================================================

A value that is not a number, or not above zero, stops the server at start-up with a message
that names the variable, rather than failing request by request.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, fields

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from agentic_extractor.loading import ConfigError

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
    jobs_keep: int = 200
    jobs_keep_mb: int = 256
    reports_keep: int = 100
    session_hours: float = 12.0
    page_cache_mb: int = 64
    page_renders: int = 4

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
    """MB of 8-bit RGB images for these pages (in points) at ``dpi``."""
    scale = dpi / 72
    return sum(w * scale * h * scale * 3 for w, h in page_sizes) / 2**20


class _TooLarge(Exception):
    """A body that grew past the limit while it was read."""


class BodyLimit:
    """413 for a body over the upload limit: from its ``Content-Length`` before it is read, or,
    for a body sent without one (chunked), as soon as the bytes read pass the limit."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes + BODY_MARGIN

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        length = dict(scope["headers"]).get(b"content-length")
        if length is not None and length.isdigit() and int(length) > self.max_bytes:
            await self._refuse(send)
            return
        read = 0
        too_large = refused = False

        async def counted() -> Message:
            nonlocal read, too_large
            message = await receive()
            if message["type"] == "http.request":
                read += len(message.get("body", b""))
                if read > self.max_bytes:
                    too_large = True
                    raise _TooLarge
            return message

        async def watched(message: Message) -> None:
            # Whatever the app makes of the body it could not finish reading (FastAPI answers
            # 400), the client is told why: 413, in place of the app's own answer.
            nonlocal refused
            if too_large:
                if not refused:
                    refused = True
                    await self._refuse(send)
                return
            await send(message)

        try:
            await self.app(scope, counted, watched)
        except _TooLarge:
            if not refused:
                await self._refuse(send)

    @staticmethod
    async def _refuse(send: Send) -> None:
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
