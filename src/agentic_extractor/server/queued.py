"""Running long work on the job queue from a route.

Every extraction and evaluation runs on the queue (`server/jobs.py`), so they share one limit
on how many run at once (``AGX_JOB_WORKERS``). A route that answers when the work is done waits
on the event loop, not on a request thread, so many waiting callers cannot starve the other
routes (such as the job polling the web app relies on).
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from agentic_extractor.server.jobs import (
    Job,
    JobCancelled,
    JobQueue,
    QueueFull,
    ServerStopping,
    Work,
)
from agentic_extractor.server.jobs import (
    failure_message as queue_failure_message,
)


def route_failure_message(exc: Exception) -> str:
    """A failed job's error for the client: an HTTP error's detail (a route's own refusal,
    raised inside the job), else what the queue says (``jobs.failure_message``)."""
    if isinstance(exc, HTTPException):
        return str(exc.detail)
    return queue_failure_message(exc)


def busy(exc: QueueFull) -> JSONResponse:
    """The answer when the queue is full: 429, and when to try again."""
    return JSONResponse(
        {"detail": f"busy: {exc}; retry shortly"}, status_code=429, headers={"Retry-After": "30"}
    )


def submit(
    jobs: JobQueue, work: Work, meta: dict[str, Any], cleanup: Callable[[], None] | None = None
) -> Job | JSONResponse:
    """Queue ``work``; the job, or a 429 answer when the queue is full (``cleanup`` called)."""
    try:
        return jobs.submit(work, meta, cleanup)
    except QueueFull as exc:
        return busy(exc)


async def run_queued(
    jobs: JobQueue,
    work: Work,
    meta: dict[str, Any],
    disconnected: Callable[[], Awaitable[bool]] | None = None,
    poll_s: float = 0.5,
    cleanup: Callable[[], None] | None = None,
) -> Any:
    """Queue ``work`` and wait for it. Returns its result, or an error response: 429 when the
    queue is full, 409 when the job was cancelled (``DELETE /api/jobs/{id}``), 503 when the
    server is shutting down; anything else the work raised is re-raised.

    Only the queue settles a job's outcome; this only waits for it. If the caller goes away,
    the job is cancelled so it makes no more model calls: on shutdown the wait itself is
    cancelled, and a disconnected client is detected by polling ``disconnected``
    (``Request.is_disconnected``) every ``poll_s`` seconds (499, which no one receives).
    """
    job = submit(jobs, work, meta, cleanup)
    if isinstance(job, JSONResponse):
        return job
    waiting = asyncio.wrap_future(job.outcome)
    try:
        while True:
            # asyncio.wait leaves ``waiting`` alone on a timeout and when this task is cancelled.
            done, _ = await asyncio.wait({waiting}, timeout=poll_s)
            if done:
                return _outcome(waiting)
            if disconnected is not None and await disconnected():
                _abandon(jobs, job, waiting)
                return JSONResponse({"detail": "the client went away"}, status_code=499)
    except asyncio.CancelledError:
        _abandon(jobs, job, waiting)
        raise


def _outcome(waiting: asyncio.Future[Any]) -> Any:
    """The job's result, or the answer for a job that was cancelled or stopped by shutdown."""
    try:
        return waiting.result()
    except ServerStopping as exc:
        return JSONResponse({"detail": str(exc)}, status_code=503, headers={"Retry-After": "30"})
    except JobCancelled as exc:
        return JSONResponse({"detail": f"the job was cancelled: {exc}"}, status_code=409)


def _abandon(jobs: JobQueue, job: Job, waiting: asyncio.Future[Any]) -> None:
    """Cancel the job and consume its outcome when it arrives, so asyncio does not log an
    unretrieved exception."""
    jobs.cancel(job)
    waiting.add_done_callback(lambda f: f.cancelled() or f.exception())


def accepted(request: Request, jobs: JobQueue, job: Job | JSONResponse) -> Any:
    """The 202 answer for a queued job (its summary and where to poll), or the 429 as it is."""
    if isinstance(job, JSONResponse):
        return job
    return {
        **job.summary(jobs.position(job)),
        "status_url": str(request.url_for("job_status", job_id=job.id)),
    }
