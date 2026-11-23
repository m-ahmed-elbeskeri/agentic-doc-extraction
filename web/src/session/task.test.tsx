import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { JOB_CANCELLED, JOB_LOST } from "@/api/pollJob";

import type { Task } from "./task";
import { createTask, useTask } from "./task";

/** A task whose answer the test gives by hand. */
function manual() {
  let finish!: (value: string) => void;
  let fail!: (e: Error) => void;
  let report!: (p: number) => void;
  let cancelWith!: (request: () => Promise<unknown>) => void;
  let aborted = false;
  let starts = 0;
  const task = createTask<string, number, string>(
    (_args, io) =>
      new Promise<string>((resolve, reject) => {
        starts += 1;
        finish = resolve;
        fail = reject;
        report = io.progress;
        cancelWith = io.cancelWith;
        io.signal.addEventListener("abort", () => (aborted = true));
      }),
  );
  return {
    task,
    finish: (v: string) => finish(v),
    fail: (e: Error) => fail(e),
    report: (p: number) => report(p),
    cancelWith: (request: () => Promise<unknown>) => cancelWith(request),
    starts: () => starts,
    aborted: () => aborted,
  };
}

function Status({ task }: { task: Task<string, number, string> }) {
  const s = useTask(task);
  return <p>{s.running ? `running ${s.args} ${s.progress ?? "-"}` : (s.error ?? "idle")}</p>;
}

describe("createTask", () => {
  it("reports progress, then hands the result to whoever listens", async () => {
    const m = manual();
    const results: string[] = [];
    m.task.onDone((r) => results.push(r));
    m.task.start("a.pdf");
    expect(m.task.getState()).toMatchObject({ running: true, args: "a.pdf" });
    m.report(3);
    expect(m.task.getState().progress).toBe(3);
    await act(async () => m.finish("done"));
    expect(results).toEqual(["done"]);
    expect(m.task.getState()).toMatchObject({ running: false, since: null, args: null, error: null });
  });

  it("runs one at a time: a second start while running is ignored", () => {
    const m = manual();
    m.task.start("a");
    m.task.start("b");
    expect(m.starts()).toBe(1);
    expect(m.task.getState().args).toBe("a");
  });

  it("keeps the error, and clears it on the next start", async () => {
    const m = manual();
    m.task.start("a");
    await act(async () => m.fail(new Error("bad page")));
    expect(m.task.getState().error).toBe("bad page");
    m.task.start("a");
    expect(m.task.getState().error).toBeNull();
  });

  it("settles even when a listener throws: reports it, still tells the others, and can start again", async () => {
    const m = manual();
    const results: string[] = [];
    m.task.onDone(() => {
      throw new Error("listener broke");
    });
    m.task.onDone((r) => results.push(r));
    m.task.start("a");
    await act(async () => m.finish("done"));
    expect(results).toEqual(["done"]);
    expect(m.task.getState()).toMatchObject({ running: false, error: "listener broke" });
    m.task.start("b");
    expect(m.task.getState()).toMatchObject({ running: true, args: "b" });
  });

  it("abandons quietly: aborts the work, reports no error and drops a late answer", async () => {
    const m = manual();
    const results: string[] = [];
    m.task.onDone((r) => results.push(r));
    m.task.start("a");
    m.task.abandon();
    expect(m.aborted()).toBe(true);
    await act(async () => m.finish("late"));
    expect(results).toEqual([]);
    expect(m.task.getState()).toMatchObject({ running: false, error: null });
  });

  it("cancels through the work's own request, and hands over a result that beat the cancel", async () => {
    const m = manual();
    const results: string[] = [];
    m.task.onDone((r) => results.push(r));
    m.task.start("a");
    m.task.cancel();
    expect(m.task.getState()).toMatchObject({ running: true, stopping: true });
    const request = vi.fn(() => Promise.resolve());
    m.cancelWith(request); // the job is queued now: the cancel goes out
    m.cancelWith(request);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => m.finish("finished first"));
    expect(results).toEqual(["finished first"]);
    expect(m.task.getState()).toMatchObject({ running: false, stopping: false, cancelled: false });
  });

  it("outlives the component that shows it: a remount finds it still running", async () => {
    const m = manual();
    const first = render(<Status task={m.task} />);
    act(() => m.task.start("a.pdf"));
    screen.getByText("running a.pdf -");
    first.unmount(); // leave the page mid-run
    act(() => m.report(2));
    render(<Status task={m.task} />);
    screen.getByText("running a.pdf 2");
    await act(async () => m.finish("done"));
    screen.getByText("idle");
  });
});

describe("createTask, a lost job", () => {
  it("offers to cancel a job it lost track of, until the task is abandoned", async () => {
    const m = manual();
    const cancel = vi.fn(() => Promise.resolve());
    m.task.start("a");
    m.cancelWith(cancel);
    await act(async () => m.fail(new ApiError(0, "j1", JOB_LOST, "lost track of job j1")));
    expect(m.task.getState().lost).toBe("j1");
    m.task.abandon(); // the app goes away
    m.task.cancelLost();
    expect(cancel).not.toHaveBeenCalled(); // nothing left to cancel from before
  });

  it("drops a late answer to cancelling a lost job once a newer run has started", async () => {
    const m = manual();
    let answer!: () => void;
    const cancel = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    m.task.start("a");
    m.cancelWith(cancel);
    await act(async () => m.fail(new ApiError(0, "j1", JOB_LOST, "lost track of job j1")));
    m.task.cancelLost(); // sent; its answer is slow
    m.task.start("b"); // a new run meanwhile
    await act(async () => answer());
    // The answer was about "a": "b" is neither cancelled nor stopped.
    expect(m.task.getState()).toMatchObject({ running: true, args: "b", cancelled: false });
    await act(async () => m.finish("done"));
    expect(m.task.getState()).toMatchObject({ running: false, cancelled: false, result: "done" });
  });

  it("still marks the lost job cancelled when its answer comes before any new run", async () => {
    const m = manual();
    m.task.start("a");
    m.cancelWith(() => Promise.resolve());
    await act(async () => m.fail(new ApiError(0, "j1", JOB_LOST, "lost track of job j1")));
    await act(async () => m.task.cancelLost());
    expect(m.task.getState()).toMatchObject({ lost: null, cancelled: true });
  });
});

describe("createTask, Cancel before the server has named a job", () => {
  it("stops an upload still being sent and ends cancelled, not stopping for good", async () => {
    // The work never answers on its own: only the abort ends it, as a fetch does.
    const task = createTask<string, number, string>((_args, io) => {
      io.uploading(true);
      return new Promise<string>((_resolve, reject) =>
        io.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      );
    });
    task.start("big.pdf");
    task.cancel();
    expect(task.getState().stopping).toBe(true);
    await act(async () => {});
    expect(task.getState()).toMatchObject({ running: false, stopping: false, cancelled: true, error: null });
  });
});

describe("createTask, Cancel before the server answers a submit that is not an upload", () => {
  it("lets the answer arrive and cancels the job it names, never dropping it", async () => {
    let name!: (id: string) => void;
    const cancelled = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
    let signal!: AbortSignal;
    const task = createTask<string, number, string>((_args, io) => {
      signal = io.signal;
      return new Promise<string>((_resolve, reject) => {
        name = (id) => {
          io.identify(id);
          io.cancelWith(() => cancelled(id));
          reject(new ApiError(200, null, JOB_CANCELLED, "cancelled"));
        };
      });
    });
    task.start("eval");
    task.cancel();
    expect(signal.aborted).toBe(false); // the request goes on
    await act(async () => name("e1"));
    expect(cancelled).toHaveBeenCalledWith("e1");
    expect(task.getState()).toMatchObject({ running: false, cancelled: true });
  });
});
