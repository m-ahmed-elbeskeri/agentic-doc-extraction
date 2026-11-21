"""A small in-process job queue for extractions.

A cold scanned form takes about 90 seconds (see docs/DEPLOYMENT.md), longer than the request
timeout of many load balancers, so the web app submits extractions as jobs and polls for the
result. Jobs run on a fixed pool of worker threads; OCR inside them is further limited by the
process-wide OCR budget (`ocr.workers`), so a burst of jobs queues instead of overloading the CPU.
The queue is bounded: when it is full, submitting fails fast and the client is told to retry.

Jobs live in this process's memory, so they are lost on restart and not shared between server
processes. Running several servers behind a load balancer needs a shared queue (Redis, a
database table, a cloud queue) in place of this class; the HTTP contract can stay the same.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Literal

log = logging.getLogger(__name__)

Status = Literal["queued", "running", "done", "failed"]


class QueueFull(RuntimeError):
    """Too many jobs are waiting; the caller should retry later."""


@dataclass
class Job:
    id: str
    meta: dict[str, Any]
    status: Status = "queued"
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None
    result: dict[str, Any] | None = None
    error: str | None = None

    def summary(self, position: int | None) -> dict[str, Any]:
        """Everything but the result, which can be large."""
        now = time.time()
        return {
            "id": self.id,
            "status": self.status,
            "position": position,  # jobs ahead of this one, while it is queued
            "created": self.created,
            "waited_s": round((self.started or now) - self.created, 1),
            "elapsed_s": round((self.finished or now) - self.started, 1) if self.started else None,
            "error": self.error,
            **self.meta,
        }


class JobQueue:
    def __init__(self, workers: int = 2, max_queued: int = 50, keep: int = 200) -> None:
        self.max_queued = max_queued
        self.keep = keep
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="job")
        self._jobs: OrderedDict[str, Job] = OrderedDict()
        self._lock = threading.Lock()

    def submit(self, work: Callable[[], dict[str, Any]], meta: dict[str, Any]) -> Job:
        with self._lock:
            if self._queued() >= self.max_queued:
                raise QueueFull(f"{self.max_queued} jobs are already waiting")
            job = Job(id=uuid.uuid4().hex[:16], meta=meta)
            self._jobs[job.id] = job
            self._trim()
        self._pool.submit(self._run, job, work)
        return job

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def position(self, job: Job) -> int | None:
        """How many queued jobs were submitted before this one (None once it has started)."""
        if job.status != "queued":
            return None
        with self._lock:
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
            counts = {"queued": 0, "running": 0, "done": 0, "failed": 0}
            for job in self._jobs.values():
                counts[job.status] += 1
            return {**counts, "max_queued": self.max_queued}

    def shutdown(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)

    # ------------------------------------------------------------------ internals
    def _run(self, job: Job, work: Callable[[], dict[str, Any]]) -> None:
        job.status, job.started = "running", time.time()
        try:
            job.result = work()
            job.status = "done"
        except Exception as exc:  # reported to the client, not raised in a worker thread
            log.exception("job %s failed", job.id)
            job.error = getattr(exc, "detail", None) or str(exc) or type(exc).__name__
            job.status = "failed"
        finally:
            job.finished = time.time()

    def _queued(self) -> int:
        return sum(1 for j in self._jobs.values() if j.status == "queued")

    def _trim(self) -> None:
        """Forget the oldest finished jobs beyond `keep`; never one still queued or running."""
        finished = [j.id for j in self._jobs.values() if j.status in ("done", "failed")]
        for job_id in finished[: max(0, len(self._jobs) - self.keep)]:
            del self._jobs[job_id]
