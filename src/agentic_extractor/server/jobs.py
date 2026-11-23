"""A small in-process job queue for extractions and evaluations.

A cold scanned form takes about 90 seconds (see docs/DEPLOYMENT.md), longer than the request
timeout of many load balancers, so the web app submits work as jobs and polls for the result.
Jobs run on a fixed pool of worker threads; OCR inside them is further limited by the
process-wide OCR budget (`ocr.workers`), so a burst of jobs queues instead of overloading the CPU.
The queue is bounded: when it is full, submitting fails fast and the client is told to retry.

A job can be cancelled. One still queued never runs; one running is asked to stop, and stops at
its next step (between two agents, or between two eval cases: see ``RunStopped``), so a
cancelled run makes no further model calls. A job's ``outcome`` is settled by the queue alone:
waiting on it, or abandoning the wait, never changes the job.

Jobs live in this process's memory, so they are lost on restart and not shared between server
processes. Running several servers behind a load balancer needs a shared queue (Redis, a
database table, a cloud queue) in place of this class; the HTTP contract can stay the same.
"""

from __future__ import annotations

import json
import logging
import threading
import time
import uuid
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Literal

from agentic_extractor.core.state import RunStopped
from agentic_extractor.errors import SERVER_ERRORS, USER_MISTAKES, one_line

log = logging.getLogger(__name__)

# What a client is told about a job that failed for a reason that is not theirs: the details
# (a traceback, a path on the server) go to the log only.
BUG_MESSAGE = "the job failed on the server (see the server log)"


def failure_message(exc: Exception) -> str:
    """A failed job's error for the client: a user mistake or a server lookup in one line (a
    bad profile, a refused key, an upload no longer kept), else :data:`BUG_MESSAGE`. The routes
    add their HTTP errors' details (``queued.route_failure_message``)."""
    if isinstance(exc, (*USER_MISTAKES, *SERVER_ERRORS)):
        return one_line(exc)
    return BUG_MESSAGE


Describe = Callable[[Exception], str]


Status = Literal["queued", "running", "done", "failed", "cancelled"]
FINISHED: frozenset[Status] = frozenset({"done", "failed", "cancelled"})


class QueueFull(RuntimeError):
    """Too many jobs are waiting; the caller should retry later."""


class JobCancelled(RuntimeError):
    """The job was cancelled before it finished."""


class ServerStopping(JobCancelled):
    """The job did not run, or did not finish, because the server is shutting down."""


@dataclass(frozen=True)
class JobControl:
    """What running work sees of its job: a flag to stop at, and a place to report progress."""

    stop: threading.Event
    progress: Callable[[str], None]


Work = Callable[[JobControl], dict[str, Any]]


@dataclass
class Job:
    id: str
    meta: dict[str, Any]
    status: Status = "queued"
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None
    result: dict[str, Any] | None = None
    result_bytes: int = 0  # the result's size as JSON, counted against the queue's byte budget
    error: str | None = None
    progress: str | None = None  # what the work last reported ("case 2 of 5")
    # Settled by the queue only (a result, what the work raised, or JobCancelled); callers wait
    # on it without being able to cancel it (see `server/queued.py`).
    outcome: Future[dict[str, Any]] = field(default_factory=Future, repr=False)
    stop: threading.Event = field(default_factory=threading.Event, repr=False)
    _task: Future[None] | None = field(default=None, repr=False)  # the worker's run of it
    # Called once if the job ends any way but done (refused, cancelled, failed): what it holds
    # on disk for its work, a staged upload say, is let go.
    cleanup: Callable[[], None] | None = field(default=None, repr=False)

    def summary(self, position: int | None) -> dict[str, Any]:
        """Everything but the result, which can be large."""
        now = time.time()
        return {
            "id": self.id,
            "status": self.status,
            "position": position,  # jobs ahead of this one, while it is queued
            "created": self.created,
            "waited_s": round((self.started or self.finished or now) - self.created, 1),
            "elapsed_s": round((self.finished or now) - self.started, 1) if self.started else None,
            "error": self.error,
            "progress": self.progress,
            "stopping": self.status == "running" and self.stop.is_set(),
            **self.meta,
        }


class JobQueue:
    def __init__(
        self,
        workers: int = 2,
        max_queued: int = 50,
        keep: int = 200,
        describe_failure: Describe = failure_message,
        keep_bytes: int = 256 * 2**20,
    ) -> None:
        self.max_queued = max_queued
        self.keep = keep
        # Finished jobs' results kept in memory, at most this many bytes as JSON: an eval of
        # many cases and repeats can be megabytes (its run folder on disk keeps it anyway).
        self.keep_bytes = keep_bytes
        self.describe_failure = describe_failure  # what a failed job's client is told
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="job")
        self._jobs: OrderedDict[str, Job] = OrderedDict()
        self._lock = threading.Lock()
        # Cleanups of jobs that ended without finishing, run once the lock is let go.
        self._cleanups: list[tuple[str, Callable[[], None]]] = []

    def submit(
        self, work: Work, meta: dict[str, Any], cleanup: Callable[[], None] | None = None
    ) -> Job:
        """Queue ``work``. After :meth:`shutdown` the job is recorded as failed at once.
        ``cleanup`` is called if the job ends any way but done, and if the queue refuses it."""
        with self._lock:
            full = self._queued() >= self.max_queued
            if not full:
                job = Job(id=uuid.uuid4().hex[:16], meta=meta, cleanup=cleanup)
                self._jobs[job.id] = job
                self._trim()
        if full:  # the staged file goes outside the lock: deleting it can be slow
            if cleanup is not None:
                cleanup()
            raise QueueFull(f"{self.max_queued} jobs are already waiting")
        try:
            job._task = self._pool.submit(self._run, job, work)
        except RuntimeError:  # the pool was shut down: never leave the job queued for ever
            with self._lock:
                if job.status == "queued":  # (unless shutdown has failed it already)
                    stopping = ServerStopping("the server is stopping")
                    self._finish(job, "failed", error=str(stopping), exception=stopping)
            self._clean_up()
        return job

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def cancel(self, job: Job) -> bool:
        """Stop ``job``: a queued one never runs, a running one stops at its next step.

        False if it had already finished. A running job keeps the status ``running`` (with
        ``stopping`` in its summary) until its work notices; then it is ``cancelled``.
        """
        with self._lock:
            if job.status in FINISHED:
                return False
            job.stop.set()
            if job.status == "queued" and job._task is not None and job._task.cancel():
                self._finish(job, "cancelled", error="cancelled before it ran")
        self._clean_up()
        return True

    def position(self, job: Job) -> int | None:
        """How many queued jobs were submitted before this one (None once it has started)."""
        with self._lock:
            if job.status != "queued":
                return None
            ahead = 0
            for other in self._jobs.values():
                if other.id == job.id:
                    return ahead
                ahead += other.status == "queued"
        return None

    def recent(self, limit: int = 50) -> list[Job]:
        with self._lock:
            return list(reversed(self._jobs.values()))[:limit]

    def stats(self) -> dict[str, int]:
        with self._lock:
            counts = dict.fromkeys(("queued", "running", "done", "failed", "cancelled"), 0)
            for job in self._jobs.values():
                counts[job.status] += 1
            return {**counts, "max_queued": self.max_queued}

    def shutdown(self) -> None:
        """Stop taking work: queued jobs fail, running ones are asked to stop."""
        self._pool.shutdown(wait=False, cancel_futures=True)
        with self._lock:
            for job in self._jobs.values():
                if job.status == "queued":
                    stopping = ServerStopping("the server stopped before this job ran")
                    self._finish(job, "failed", error=str(stopping), exception=stopping)
                elif job.status == "running":
                    job.stop.set()
        self._clean_up()

    # ------------------------------------------------------------------ internals
    def _run(self, job: Job, work: Work) -> None:
        with self._lock:  # a job's status changes under the lock its readers take
            if job.status != "queued":  # failed by a shutdown while the worker picked it up
                return
            cancelled = job.stop.is_set()  # as the worker picked it up: never start it
            if cancelled:
                self._finish(job, "cancelled", error="cancelled before it ran")
            else:
                job.status, job.started = "running", time.time()
        if cancelled:
            self._clean_up()
            return

        def report(text: str) -> None:
            with self._lock:
                job.progress = text

        try:
            result = work(JobControl(job.stop, report))
        except RunStopped:
            with self._lock:
                self._finish(job, "cancelled", error="cancelled while it ran")
            self._clean_up()
        except Exception as exc:  # reported to the client, not raised in a worker thread
            log.exception("job %s failed", job.id)
            with self._lock:
                self._finish(job, "failed", error=self.describe_failure(exc), exception=exc)
            self._clean_up()
        else:
            size = len(json.dumps(result, default=str))  # outside the lock: it can be large
            with self._lock:
                job.result, job.result_bytes = result, size
                self._finish(job, "done")
                self._trim()

    def _finish(
        self,
        job: Job,
        status: Status,
        *,
        error: str | None = None,
        exception: BaseException | None = None,
    ) -> None:
        """Record how ``job`` ended and settle its outcome. Called with the lock held; a job that
        did not finish leaves its ``cleanup`` for :meth:`_clean_up`, after the lock is let go
        (deleting a staged upload must not hold every other request to the queue)."""
        job.status, job.finished, job.error = status, time.time(), error
        if status != "done" and job.cleanup is not None:
            self._cleanups.append((job.id, job.cleanup))
            job.cleanup = None
        if status == "done":
            assert job.result is not None
            job.outcome.set_result(job.result)
        else:
            job.outcome.set_exception(exception or JobCancelled(error or status))

    def _clean_up(self) -> None:
        """Run the cleanups of the jobs that ended without finishing. Called without the lock."""
        with self._lock:
            due, self._cleanups = self._cleanups, []
        for job_id, cleanup in due:
            try:
                cleanup()
            except Exception:  # a file already gone, say: the job's ending still stands
                log.exception("cleaning up job %s", job_id)

    def _queued(self) -> int:
        return sum(1 for j in self._jobs.values() if j.status == "queued")

    def _trim(self) -> None:
        """Forget the oldest finished jobs beyond `keep`, and beyond `keep_bytes` of results
        (the newest finished job is always kept); never one still queued or running. Called
        with the lock held."""
        finished = [j.id for j in self._jobs.values() if j.status in FINISHED]
        for job_id in finished[: max(0, len(self._jobs) - self.keep)]:
            del self._jobs[job_id]
        ended = [j for j in self._jobs.values() if j.status in FINISHED]
        held = sum(j.result_bytes for j in ended)
        for job in ended[:-1]:  # oldest first
            if held <= self.keep_bytes:
                break
            held -= job.result_bytes
            del self._jobs[job.id]
