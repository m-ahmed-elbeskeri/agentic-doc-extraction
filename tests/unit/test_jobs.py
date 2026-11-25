"""The in-process job queue: ordering, positions, failures, a bounded queue, trimming,
cancelling, and waiting on a job from the event loop."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="the server tests need the server extra")

import asyncio
import threading
import time
from collections.abc import Callable
from typing import Any

from fastapi import HTTPException

from agentic_extractor.core.state import RunStopped
from agentic_extractor.server.jobs import (
    Job,
    JobCancelled,
    JobControl,
    JobQueue,
    QueueFull,
    Work,
)
from agentic_extractor.server.queued import run_queued


def finished(job: Job, timeout: float) -> bool:
    """Wait until ``job`` has finished; False if ``timeout`` ran out first."""
    try:
        job.outcome.exception(timeout=timeout)
    except TimeoutError:
        return False
    return True


def failure(job: Job) -> BaseException | None:
    """What a finished job failed with (None if it worked)."""
    return job.outcome.exception(timeout=0)


def numbered(i: int) -> Work:
    """Work whose result is ``{"i": i}``."""
    return lambda _: {"i": i}


def setting(event: threading.Event) -> Work:
    """Work that sets ``event`` (to tell whether it ran) and returns nothing."""

    def run(_: JobControl) -> dict[str, Any]:
        event.set()
        return {}

    return run


def wait_for(queue: JobQueue, job_id: str, timeout: float = 5.0) -> str:
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = queue.get(job_id)
        assert job is not None
        if job.status in ("done", "failed", "cancelled"):
            return job.status
        time.sleep(0.01)
    raise AssertionError("job did not finish")


def test_job_runs_and_keeps_its_result() -> None:
    queue = JobQueue(workers=1)
    job = queue.submit(lambda _: {"answer": 42}, {"filename": "a.pdf"})
    assert wait_for(queue, job.id) == "done"
    done = queue.get(job.id)
    assert done is not None and done.result == {"answer": 42}
    summary = done.summary(queue.position(done))
    assert summary["filename"] == "a.pdf" and summary["position"] is None
    assert summary["elapsed_s"] is not None and "result" not in summary


def test_a_failing_job_reports_its_error() -> None:
    from agentic_extractor.server.queued import route_failure_message

    queue = JobQueue(workers=1, describe_failure=route_failure_message)  # as the app makes it

    def boom(_: object) -> dict[str, Any]:
        raise HTTPException(400, "bad page")  # a user's mistake: said as it is

    job = queue.submit(boom, {})
    assert wait_for(queue, job.id) == "failed"
    failed = queue.get(job.id)
    assert failed is not None and failed.error == "bad page" and failed.result is None


def test_queued_jobs_know_their_position_and_the_queue_is_bounded() -> None:
    queue = JobQueue(workers=1, max_queued=2)
    gate = threading.Event()
    first = queue.submit(lambda _: (gate.wait(5), {})[1], {})
    deadline = time.time() + 5
    while queue.get(first.id).status != "running" and time.time() < deadline:  # type: ignore[union-attr]
        time.sleep(0.01)
    second = queue.submit(lambda _: {}, {})
    third = queue.submit(lambda _: {}, {})
    assert queue.position(second) == 0 and queue.position(third) == 1
    with pytest.raises(QueueFull):
        queue.submit(lambda _: {}, {})
    assert queue.stats()["queued"] == 2 and queue.stats()["running"] == 1
    gate.set()
    for job in (first, second, third):
        assert wait_for(queue, job.id) == "done"


def test_old_finished_jobs_are_forgotten_but_never_running_ones() -> None:
    queue = JobQueue(workers=1, keep=3)
    ids = []
    for i in range(6):
        job = queue.submit(numbered(i), {})
        wait_for(queue, job.id)
        ids.append(job.id)
    remaining = [j.id for j in queue.recent()]
    assert len(remaining) <= 4 and ids[-1] in remaining and ids[0] not in remaining


def test_a_caller_can_wait_for_a_job_and_get_what_it_raised() -> None:
    queue = JobQueue(workers=1)
    assert finished(queue.submit(lambda _: {"ok": 1}, {}), 5)

    def boom(_: object) -> dict[str, Any]:
        raise KeyError("missing")

    job = queue.submit(boom, {})
    assert finished(job, 5) and isinstance(failure(job), KeyError)


def test_shutting_down_fails_queued_jobs_so_no_one_waits_for_ever() -> None:
    queue = JobQueue(workers=1)
    gate = threading.Event()
    queue.submit(lambda _: (gate.wait(5), {})[1], {})  # keeps the one worker busy
    waiting = queue.submit(lambda _: {}, {})
    queue.shutdown()
    gate.set()
    assert finished(waiting, 1) and waiting.status == "failed"
    assert waiting.error == "the server stopped before this job ran"


def test_a_job_submitted_after_shutdown_fails_at_once_and_is_not_left_queued() -> None:
    queue = JobQueue(workers=1, max_queued=1)
    queue.shutdown()
    ran = threading.Event()
    late = [queue.submit(setting(ran), {}) for _ in range(3)]  # never QueueFull
    for job in late:
        assert finished(job, 0) and job.status == "failed"
        assert job.error == "the server is stopping" and isinstance(failure(job), JobCancelled)
    assert queue.stats()["queued"] == 0 and queue.stats()["failed"] == 3
    assert not ran.is_set()


def test_a_shutdown_between_recording_a_job_and_queueing_it_fails_it_once() -> None:
    queue = JobQueue(workers=1)
    pool = queue._pool

    class ClosingPool:
        def submit(self, *args: object) -> None:
            queue._pool = pool
            queue.shutdown()  # fails the job just recorded
            pool.submit(lambda: None)  # raises: the pool is shut down

    queue._pool = ClosingPool()  # type: ignore[assignment]
    job = queue.submit(lambda _: {}, {})
    assert job.status == "failed" and job.error == "the server stopped before this job ran"


def test_a_cancelled_queued_job_never_runs() -> None:
    queue = JobQueue(workers=1)
    gate, ran = threading.Event(), threading.Event()
    busy = queue.submit(lambda _: (gate.wait(5), {})[1], {})
    waiting = queue.submit(setting(ran), {})
    assert queue.cancel(waiting)
    assert waiting.status == "cancelled" and isinstance(failure(waiting), JobCancelled)
    assert queue.stats()["queued"] == 0  # a cancelled job no longer holds a place
    gate.set()
    assert wait_for(queue, busy.id) == "done" and not ran.is_set()
    assert not queue.cancel(busy)  # finished: nothing to cancel


def test_a_running_job_stops_at_its_next_step_when_cancelled() -> None:
    queue = JobQueue(workers=1)
    started = threading.Event()

    def steps(control: JobControl) -> dict[str, Any]:
        control.progress("step 1 of 2")
        started.set()
        control.stop.wait(5)  # one step's work, then the check before the next
        if control.stop.is_set():
            raise RunStopped("stopped")
        return {}

    job = queue.submit(steps, {})
    assert started.wait(5)
    assert queue.cancel(job) and job.summary(None)["stopping"]
    assert wait_for(queue, job.id) == "cancelled"
    assert job.progress == "step 1 of 2" and job.error == "cancelled while it ran"


def test_an_abandoned_wait_stops_the_job_and_never_blocks_the_loop() -> None:
    """A request that goes away while its job is still queued must not hang the server."""
    queue = JobQueue(workers=1)
    gate = threading.Event()
    queue.submit(lambda _: (gate.wait(5), {})[1], {})  # keeps the one worker busy

    async def scenario() -> Job:
        task = asyncio.create_task(run_queued(queue, lambda _: {}, {}))
        await asyncio.sleep(0.05)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        return queue.recent()[0]

    abandoned = asyncio.run(asyncio.wait_for(scenario(), timeout=5))
    assert abandoned.status == "cancelled"
    gate.set()


def test_a_client_that_disconnects_stops_its_job() -> None:
    """A client that goes away while its job runs: the job is asked to stop, the wait ends."""
    queue = JobQueue(workers=1)
    checks: list[bool] = []

    def until_stopped(control: JobControl) -> dict[str, Any]:
        if control.stop.wait(5):  # a run stops at its next step once asked
            raise RunStopped
        return {"finished": True}

    async def gone_after_one_look() -> bool:
        checks.append(True)
        return len(checks) > 1

    async def scenario() -> Any:
        return await run_queued(queue, until_stopped, {}, gone_after_one_look, poll_s=0.01)

    answer = asyncio.run(asyncio.wait_for(scenario(), timeout=5))
    assert answer.status_code == 499
    job = queue.recent()[0]
    assert finished(job, 5) and job.status == "cancelled"


def test_waiting_on_a_job_returns_its_result_or_raises_what_it_raised() -> None:
    queue = JobQueue(workers=1)
    assert asyncio.run(run_queued(queue, lambda _: {"ok": 1}, {})) == {"ok": 1}

    def boom(_: object) -> dict[str, Any]:
        raise KeyError("missing")

    with pytest.raises(KeyError):
        asyncio.run(run_queued(queue, boom, {}))


def test_a_waited_on_job_that_is_cancelled_or_stopped_answers_409_or_503() -> None:
    """POST /api/extract waits on its job: a cancel (DELETE /api/jobs/{id}) or a shutdown while
    it is queued is an answer, not a 500."""

    async def scenario(end: str) -> Any:
        queue = JobQueue(workers=1)
        gate = threading.Event()
        queue.submit(lambda _: (gate.wait(5), {})[1], {})  # keeps the one worker busy
        task = asyncio.create_task(run_queued(queue, lambda _: {"ran": True}, {}))
        await asyncio.sleep(0.05)
        waiting = queue.recent()[0]
        if end == "cancel":
            queue.cancel(waiting)
        else:
            queue.shutdown()
        answer = await asyncio.wait_for(task, timeout=5)
        gate.set()
        return answer

    cancelled = asyncio.run(scenario("cancel"))
    assert cancelled.status_code == 409 and b"cancelled" in cancelled.body
    stopped = asyncio.run(scenario("shutdown"))
    assert stopped.status_code == 503 and b"stopped" in stopped.body


def test_a_failed_job_tells_the_client_a_users_mistake_but_not_a_bugs_details() -> None:
    from fastapi import HTTPException

    from agentic_extractor.errors import ConfigError
    from agentic_extractor.server.jobs import BUG_MESSAGE, failure_message
    from agentic_extractor.server.queued import route_failure_message

    # The routes' own refusals are theirs to word; the queue itself knows nothing of HTTP.
    refused = HTTPException(400, "unknown profile 'x'")
    assert route_failure_message(refused) == "unknown profile 'x'"
    assert failure_message(refused) == BUG_MESSAGE
    for describe in (failure_message, route_failure_message):
        assert describe(ConfigError("dataset evals/x.yaml: bad")) == "dataset evals/x.yaml: bad"
    leaky = OSError(2, "No such file", "C:/Users/someone/secret/path.pdf")
    assert failure_message(leaky) == route_failure_message(leaky) == BUG_MESSAGE
    queue = JobQueue(workers=1)
    try:
        job = queue.submit(lambda _: (_ for _ in ()).throw(leaky), {})
        assert finished(job, 5) and job.status == "failed" and job.error == BUG_MESSAGE
    finally:
        queue.shutdown()


def _returning(result: dict[str, Any]) -> Callable[[object], dict[str, Any]]:
    return lambda _: result


def test_finished_results_are_kept_within_a_byte_budget_oldest_forgotten_first() -> None:
    """Results can be megabytes (an eval of many repeats): past the budget the oldest finished
    jobs go, never the newest and never one still waiting or running."""
    queue = JobQueue(workers=1, keep_bytes=2500)
    try:
        jobs = []
        for n in range(4):
            job = queue.submit(_returning({"n": n, "pad": "x" * 1000}), {})  # about 1 KB
            assert finished(job, 5)
            jobs.append(job)
        kept = [j for j in jobs if queue.get(j.id) is not None]
        assert kept == jobs[-2:]  # two results fit in 2.5 KB; the oldest two are forgotten
        big = queue.submit(lambda _: {"pad": "x" * 10_000}, {})
        assert finished(big, 5) and queue.get(big.id) is not None  # the newest always stays
    finally:
        queue.shutdown()


def test_a_cancelled_jobs_cleanup_runs_after_the_queue_lock_is_let_go() -> None:
    """Deleting a staged upload must not hold every other request to the queue."""
    queue = JobQueue(workers=1, max_queued=1)
    release = threading.Event()
    busy = queue.submit(lambda _: {"held": release.wait(5)}, {})  # keeps the one worker busy
    deadline = time.time() + 5
    while busy.status != "running" and time.time() < deadline:
        time.sleep(0.01)
    held_lock: list[bool] = []

    def cleanup() -> None:
        held_lock.append(queue._lock.locked())

    waiting = queue.submit(numbered(1), {}, cleanup=cleanup)
    assert queue.cancel(waiting) and held_lock == [False]
    queue.submit(numbered(2), {}, cleanup=cleanup)  # takes the one place in the queue
    with pytest.raises(QueueFull):  # a refused job's file goes too, outside the lock
        queue.submit(numbered(3), {}, cleanup=cleanup)
    assert held_lock == [False, False]
    release.set()
    queue.shutdown()
