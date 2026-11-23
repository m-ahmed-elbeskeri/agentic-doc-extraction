// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeExtract, makeJob, makeJobAccepted } from "@/test/fixtures";

import { api } from "./client";
import { isUnreachable } from "./http";
import { JOB_LOST, lostJob, pollDelay } from "./pollJob";
import { NetworkError } from "./timeout";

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

  it("counts a resumed job's run so far, and only stops following it at the deadline: no cancel", async () => {
    // Run 10 s before this page picked it up: past a 5 s limit already.
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(ok(makeJob({ id: "old", status: "running", waited_s: 3, elapsed_s: 10 })))
      .mockReturnValue(ok(makeJob({ id: "old", status: "cancelled" })));
    vi.stubGlobal("fetch", fetchMock);
    const failure: unknown = await api
      .followExtractJob("old", undefined, { timeoutMs: 5_000 })
      .catch((e: unknown) => e);
    expect(failure).toMatchObject({
      code: JOB_LOST,
      message: "stopped following job old after 5 s of running; it may still be running",
    });
    expect(lostJob(failure)).toBe("old"); // so the task offers to cancel it
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1); // no DELETE: the paid work is kept
  });

  it("does not count the time the job waited in the queue", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const result = makeExtract({ run_id: "r3" });
    let polls = 0;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") throw new Error("must not cancel");
      polls++;
      // Queued for the first 20 answers (well past the 5 s limit), then run 2 s and done.
      if (polls === 1) return ok(makeJobAccepted({ id: "q", status: "queued", waited_s: 0, elapsed_s: null }));
      if (polls < 20) return ok(makeJob({ id: "q", status: "queued", waited_s: polls, elapsed_s: null }));
      if (polls < 22) return ok(makeJob({ id: "q", status: "running", waited_s: 20, elapsed_s: 2 }));
      return ok(makeJob({ id: "q", status: "done", waited_s: 20, elapsed_s: 4, result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const job = api.extractJob({ sample: "a.pdf" }, undefined, { timeoutMs: 5_000 });
    await vi.runAllTimersAsync();
    await expect(job).resolves.toEqual(result);
    expect(polls).toBe(22);
  });

  it("surfaces a TypeError from its own code, not retried as an unreachable server", async () => {
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(ok(makeJobAccepted({ id: "j", status: "running" })))
      .mockReturnValue(ok(makeJob({ id: "j", status: "running" })));
    vi.stubGlobal("fetch", fetchMock);
    const bug = new TypeError("cannot read properties of undefined");
    let parsed = 0;
    // Our own parse of the poll's answer (the second) throws, as a bug in a .then callback would.
    const json = vi.spyOn(Response.prototype, "json").mockImplementation(function (this: Response) {
      return ++parsed === 2 ? Promise.reject(bug) : this.text().then((text) => JSON.parse(text) as unknown);
    });
    await expect(api.extractJob({ sample: "a.pdf" })).rejects.toBe(bug);
    json.mockRestore();
    expect(fetchMock).toHaveBeenCalledTimes(2); // the poll was not tried again
  });

  it("counts only fetch's own failures as unreachable", () => {
    expect(isUnreachable(new TypeError("x is not a function"))).toBe(false);
    expect(isUnreachable(new NetworkError(new TypeError("Failed to fetch")))).toBe(true);
  });
});

describe("how often a job is asked about", () => {
  it("asks quickly at first, once a second for a minute, then every 5 s, and seldom in a hidden tab", () => {
    expect([0, 3].map((n) => pollDelay(n, 0, false))).toEqual([300, 300]);
    expect(pollDelay(4, 10_000, false)).toBe(1000);
    expect(pollDelay(60, 60_000, false)).toBe(5000);
    expect(pollDelay(0, 0, true)).toBe(10_000);
    expect(pollDelay(60, 120_000, true)).toBe(10_000);
  });

  it("spaces its reads out as a long job goes on", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((url: string) =>
      ok(
        url === "/api/jobs" ? makeJobAccepted({ id: "j", status: "running" }) : makeJob({ id: "j", status: "running" }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    void api.extractJob({ sample: "a.pdf" }, undefined, { timeoutMs: 10 * 60_000 }).catch(() => {});
    await vi.advanceTimersByTimeAsync(60_000); // the first minute: 4 quick reads, then one a second
    const inFirstMinute = fetchMock.mock.calls.length;
    expect(inFirstMinute).toBeGreaterThan(55);
    await vi.advanceTimersByTimeAsync(60_000); // the next minute: one every 5 s
    const inSecondMinute = fetchMock.mock.calls.length - inFirstMinute;
    expect(inSecondMinute).toBeGreaterThanOrEqual(11);
    expect(inSecondMinute).toBeLessThanOrEqual(13);
  });

  it("asks only every 10 s while the tab is hidden", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("document", { hidden: true }); // a tab out of sight
    const fetchMock = vi.fn((url: string) =>
      ok(
        url === "/api/jobs" ? makeJobAccepted({ id: "j", status: "running" }) : makeJob({ id: "j", status: "running" }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    void api.extractJob({ sample: "a.pdf" }, undefined, { timeoutMs: 10 * 60_000 }).catch(() => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(8); // the submit, then a read every 10 s
  });
});
