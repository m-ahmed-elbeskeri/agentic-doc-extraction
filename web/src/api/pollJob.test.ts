// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeExtract, makeJob, makeJobAccepted } from "../test/fixtures";
import { api } from "./client";
import { JOB_LOST, lostJob } from "./pollJob";

afterEach(() => {
  vi.useRealTimers();
});

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const status = (code: number) => Promise.resolve(new Response(JSON.stringify({ detail: "down" }), { status: code }));

describe("following a job through a bad connection", () => {
  it("tries a failed poll again (no answer, 502-504) and carries on with the job", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const result = makeExtract({ run_id: "r9" });
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(ok(makeJobAccepted({ id: "j", status: "running" })))
      .mockRejectedValueOnce(new TypeError("Failed to fetch")) // the server restarting
      .mockReturnValueOnce(status(503))
      .mockReturnValueOnce(ok(makeJob({ id: "j", status: "done", result })));
    vi.stubGlobal("fetch", fetchMock);
    const job = api.extractJob({ sample: "a.pdf" });
    await vi.runAllTimersAsync();
    await expect(job).resolves.toEqual(result);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("does not retry the server's real answer about the job", async () => {
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(ok(makeJobAccepted({ id: "j", status: "running" })))
      .mockReturnValueOnce(status(500));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.extractJob({ sample: "a.pdf" })).rejects.toMatchObject({ status: 500 });
  });

  it("says it lost track of the job, which may still run, once the deadline passes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi.fn().mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    fetchMock.mockReturnValueOnce(ok(makeJobAccepted({ id: "gone-quiet", status: "running" })));
    vi.stubGlobal("fetch", fetchMock);
    const job = api.extractJob({ sample: "a.pdf" }, undefined, { timeoutMs: 5_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(20_000);
    const failure = await job;
    expect(failure).toMatchObject({ code: JOB_LOST, message: "lost track of job gone-quiet; it may still be running" });
    expect(lostJob(failure)).toBe("gone-quiet");
  });

  it("follows a job queued before, by its id", async () => {
    const result = makeExtract({ run_id: "r2" });
    const fetchMock = vi.fn().mockReturnValueOnce(ok(makeJob({ id: "old", status: "done", result })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.followExtractJob("old")).resolves.toEqual(result);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/jobs/old");
  });

  it("counts a resumed job's wait from when it was queued, not from the resume", async () => {
    // Queued 3 s and run 10 s before this page picked it up: past a 5 s limit already.
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(ok(makeJob({ id: "old", status: "running", waited_s: 3, elapsed_s: 10 })))
      .mockReturnValue(ok(makeJob({ id: "old", status: "cancelled" })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.followExtractJob("old", undefined, { timeoutMs: 5_000 })).rejects.toMatchObject({
      code: "job_timeout",
    });
    await vi.waitFor(() => expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "DELETE" })); // asked to stop
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/jobs/old");
  });
});
