// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { subscribeQuery } from "@/api/cache";
import { api, ApiError } from "@/api/client";
import { JOB_CANCELLED } from "@/api/pollJob";
import { queries } from "@/api/queries";
import type { JobStatus, RunSummary } from "@/api/types";
import { makeEvalResult, makeExtract, makeJob } from "@/test/fixtures";

import { createJobs } from "./jobs";

/** An evaluation job the test drives: it reports `job`, then ends when told, as the server says. */
function heldEvaluation() {
  let update!: (job: JobStatus) => void;
  let end!: (failure: unknown) => void;
  vi.spyOn(api, "evaluateJob").mockImplementation(
    (_body, onUpdate) =>
      new Promise((_resolve, reject) => {
        update = (job) => onUpdate?.(job);
        end = reject;
      }),
  );
  return { update: (job: JobStatus) => update(job), end: (failure: unknown) => end(failure) };
}

describe("createJobs", () => {
  it("keeps an extraction's result, and the job that made it, passing it the abort signal", async () => {
    const extract = vi.spyOn(api, "extractJob").mockImplementation(async (_opts, onUpdate) => {
      onUpdate?.(makeJob({ id: "x9", status: "done" }));
      return makeExtract({ run_id: "r1" });
    });
    const jobs = createJobs();
    jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" });
    expect(jobs.extraction.getState()).toMatchObject({ running: true, args: { strategy: "rules" } });
    await vi.waitFor(() => expect(jobs.extraction.getState()).toMatchObject({ running: false, resultId: "x9" }));
    expect(jobs.extraction.getState().result?.run_id).toBe("r1");
    expect(extract.mock.calls[0]?.[2]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("loads the list of runs again once an evaluation finishes", async () => {
    vi.spyOn(api, "evaluateJob").mockResolvedValue(makeEvalResult({ name: "new-run" }));
    const loadRuns = vi.fn(() => Promise.resolve([] as RunSummary[]));
    subscribeQuery({ ...queries.runs(), load: loadRuns }, () => {});
    const jobs = createJobs();
    jobs.evaluation.start({ dataset_file: "suite.yaml" });
    await vi.waitFor(() => expect(loadRuns).toHaveBeenCalledTimes(2));
  });

  it("cancels the job it follows on the server, and runs nothing new until that job has stopped", async () => {
    const held = heldEvaluation();
    const cancel = vi.spyOn(api, "cancelJob").mockResolvedValue(makeJob({ status: "running", stopping: true }));
    const jobs = createJobs();
    jobs.evaluation.start({ dataset_file: "suite.yaml" });
    jobs.evaluation.cancel(); // before the job is even queued: sent once it is
    expect(cancel).not.toHaveBeenCalled();
    held.update(makeJob({ id: "e1", kind: "eval", status: "queued", position: 2 }));
    expect(cancel).toHaveBeenCalledWith("e1");
    held.update(makeJob({ id: "e1", kind: "eval", status: "running", stopping: true }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(jobs.evaluation.getState()).toMatchObject({ running: true, stopping: true });
    jobs.evaluation.start({ dataset_file: "other.yaml" }); // the old job still runs on the server
    expect(api.evaluateJob).toHaveBeenCalledTimes(1);

    held.end(new ApiError(200, "cancelled while it ran", JOB_CANCELLED));
    await vi.waitFor(() => expect(jobs.evaluation.getState()).toMatchObject({ running: false, cancelled: true }));
    expect(jobs.evaluation.getState().error).toBeNull();
  });

  it("keeps a run going, and says why, when the server will not cancel it", async () => {
    const held = heldEvaluation();
    vi.spyOn(api, "cancelJob").mockRejectedValue(new ApiError(404, "unknown job"));
    const jobs = createJobs();
    jobs.evaluation.start({ dataset_file: "suite.yaml" });
    held.update(makeJob({ id: "e1", kind: "eval", status: "running" }));
    jobs.evaluation.cancel();
    await vi.waitFor(() => expect(jobs.evaluation.getState().error).toBe("Could not cancel: unknown job"));
    expect(jobs.evaluation.getState()).toMatchObject({ running: true, stopping: false });
  });

  it("takes a cancel refused as too late (409) quietly: the job's own end follows", async () => {
    const held = heldEvaluation();
    vi.spyOn(api, "cancelJob").mockRejectedValue(new ApiError(409, "job 'e1' has already finished (done)"));
    const jobs = createJobs();
    jobs.evaluation.start({ dataset_file: "suite.yaml" });
    held.update(makeJob({ id: "e1", kind: "eval", status: "running" }));
    jobs.evaluation.cancel();
    await Promise.resolve();
    expect(jobs.evaluation.getState()).toMatchObject({ running: true, stopping: true, error: null });
  });

  it("stops following everything when disposed", () => {
    vi.spyOn(api, "evaluateJob").mockReturnValue(new Promise(() => {}));
    const jobs = createJobs();
    jobs.evaluation.start({ dataset_file: "suite.yaml" });
    jobs.dispose();
    expect(jobs.evaluation.getState().running).toBe(false);
  });
});

describe("createJobs, Cancel before the server has answered an evaluation", () => {
  it("lets the 202 arrive and cancels the queued job by its id, so no paid evaluation runs on", async () => {
    let accept!: () => void;
    let sent!: AbortSignal;
    vi.spyOn(api, "evaluateJob").mockImplementation(
      (_body, onUpdate, poll) =>
        new Promise((_resolve, reject) => {
          sent = poll!.signal!;
          accept = () => {
            onUpdate?.(makeJob({ id: "e1", kind: "eval", status: "queued" }));
            reject(new ApiError(200, null, JOB_CANCELLED, "cancelled before it ran"));
          };
        }),
    );
    const cancel = vi.spyOn(api, "cancelJob").mockResolvedValue(makeJob({ id: "e1", status: "cancelled" }));
    const jobs = createJobs();
    jobs.evaluation.start({ dataset_file: "smoke.yaml" });
    jobs.evaluation.cancel(); // before the server has named the job
    expect(sent.aborted).toBe(false); // the request is let through
    accept();
    await vi.waitFor(() => expect(jobs.evaluation.getState()).toMatchObject({ running: false, cancelled: true }));
    expect(cancel).toHaveBeenCalledWith("e1");
  });
});
