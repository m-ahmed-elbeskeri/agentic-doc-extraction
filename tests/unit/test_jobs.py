"""The in-process job queue: ordering, positions, failures, a bounded queue, trimming."""

from __future__ import annotations

import threading
import time

import pytest

from agentic_extractor.server.jobs import JobQueue, QueueFull


def wait_for(queue: JobQueue, job_id: str, timeout: float = 5.0) -> str:
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = queue.get(job_id)
        assert job is not None
        if job.status in ("done", "failed"):
            return job.status
        time.sleep(0.01)
    raise AssertionError("job did not finish")


def test_job_runs_and_keeps_its_result() -> None:
    queue = JobQueue(workers=1)
    job = queue.submit(lambda: {"answer": 42}, {"filename": "a.pdf"})
    assert wait_for(queue, job.id) == "done"
    done = queue.get(job.id)
    assert done is not None and done.result == {"answer": 42}
    summary = done.summary(queue.position(done))
    assert summary["filename"] == "a.pdf" and summary["position"] is None
    assert summary["elapsed_s"] is not None and "result" not in summary


def test_a_failing_job_reports_its_error() -> None:
    queue = JobQueue(workers=1)

    def boom() -> dict:
        raise ValueError("bad page")

    job = queue.submit(boom, {})
    assert wait_for(queue, job.id) == "failed"
    failed = queue.get(job.id)
    assert failed is not None and failed.error == "bad page" and failed.result is None


def test_queued_jobs_know_their_position_and_the_queue_is_bounded() -> None:
    queue = JobQueue(workers=1, max_queued=2)
    gate = threading.Event()
    first = queue.submit(lambda: (gate.wait(5), {})[1], {})
    deadline = time.time() + 5
    while queue.get(first.id).status != "running" and time.time() < deadline:  # type: ignore[union-attr]
        time.sleep(0.01)
    second = queue.submit(lambda: {}, {})
    third = queue.submit(lambda: {}, {})
    assert queue.position(second) == 0 and queue.position(third) == 1
    with pytest.raises(QueueFull):
        queue.submit(lambda: {}, {})
    assert queue.stats()["queued"] == 2 and queue.stats()["running"] == 1
    gate.set()
    for job in (first, second, third):
        assert wait_for(queue, job.id) == "done"


def test_old_finished_jobs_are_forgotten_but_never_running_ones() -> None:
    queue = JobQueue(workers=1, keep=3)
    ids = []
    for i in range(6):
        job = queue.submit(lambda i=i: {"i": i}, {})
        wait_for(queue, job.id)
        ids.append(job.id)
    remaining = [j.id for j in queue.recent()]
    assert len(remaining) <= 4 and ids[-1] in remaining and ids[0] not in remaining
