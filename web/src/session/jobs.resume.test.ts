import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "../api/client";
import { JOB_LOST } from "../api/pollJob";
import type { JobStatus } from "../api/types";
import { makeExtract, makeJob } from "../test/fixtures";
import { createJobs } from "./jobs";

beforeEach(() => sessionStorage.clear());
const kept = () => JSON.parse(sessionStorage.getItem("agx.jobs") ?? "{}") as Record<string, { id: string }>;

describe("jobs across a reload", () => {
  it("keeps the job it follows for this tab, and forgets it once the job ends", async () => {
    let update!: (job: JobStatus) => void;
    let finish!: () => void;
    vi.spyOn(api, "extractJob").mockImplementation(
      (_opts, onUpdate) =>
        new Promise((resolve) => {
          update = (job) => onUpdate?.(job);
          finish = () => resolve(makeExtract({ run_id: "r1" }));
        }),
    );
    const jobs = createJobs();
    jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" });
    update(makeJob({ id: "x1", status: "running" }));
    expect(kept().extraction?.id).toBe("x1");
    finish();
    await vi.waitFor(() => expect(kept().extraction).toBeUndefined());
  });

  it("picks up a job a reload interrupted, as if started here, result and all", async () => {
    sessionStorage.setItem(
      "agx.jobs",
      JSON.stringify({ extraction: { id: "x1", args: { opts: { sample: "a.pdf" }, strategy: "rules" } } }),
    );
    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract({ run_id: "r1" }));
    const jobs = createJobs();
    jobs.resumeFollowed();
    expect(jobs.extraction.getState()).toMatchObject({ running: true, args: { strategy: "rules" } });
    expect(follow.mock.calls[0]?.[0]).toBe("x1");
    await vi.waitFor(() => expect(jobs.extraction.getState()).toMatchObject({ resultId: "x1" }));
    expect(jobs.extraction.getState().result?.run_id).toBe("r1");
  });

  it("times a resumed job from when the server says it started, not from the reload", async () => {
    sessionStorage.setItem(
      "agx.jobs",
      JSON.stringify({ extraction: { id: "x1", args: { opts: { sample: "a.pdf" }, strategy: "rules" } } }),
    );
    let update!: (job: JobStatus) => void;
    vi.spyOn(api, "followExtractJob").mockImplementation((_id, onUpdate) => {
      update = (job) => onUpdate?.(job);
      return new Promise(() => {});
    });
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const jobs = createJobs();
    jobs.resumeFollowed();
    expect(jobs.extraction.getState().since).toBe(1_000_000); // until the server says
    update(makeJob({ id: "x1", status: "running", waited_s: 2, elapsed_s: 30 }));
    expect(jobs.extraction.getState().since).toBe(1_000_000 - 32_000);
    update(makeJob({ id: "x1", status: "running", waited_s: 2, elapsed_s: 31 }));
    expect(jobs.extraction.getState().since).toBe(1_000_000 - 32_000); // once
  });

  it("times a job started here from its start", () => {
    let update!: (job: JobStatus) => void;
    vi.spyOn(api, "extractJob").mockImplementation((_opts, onUpdate) => {
      update = (job) => onUpdate?.(job);
      return new Promise(() => {});
    });
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    const jobs = createJobs();
    jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" });
    update(makeJob({ id: "x2", status: "running", waited_s: 9, elapsed_s: 9 }));
    expect(jobs.extraction.getState().since).toBe(5_000);
  });

  it("says when the job is no longer on the server", async () => {
    sessionStorage.setItem("agx.jobs", JSON.stringify({ evaluation: { id: "e1", args: {} } }));
    vi.spyOn(api, "followEvalJob").mockRejectedValue(new ApiError(404, "unknown job"));
    const jobs = createJobs();
    jobs.resumeFollowed();
    await vi.waitFor(() =>
      expect(jobs.evaluation.getState().error).toBe("Job e1 is no longer on the server (it was restarted)."),
    );
    expect(kept().evaluation).toBeUndefined();
  });

  it("keeps a job it lost track of, and can still cancel it", async () => {
    vi.spyOn(api, "evaluateJob").mockImplementation(async (_body, onUpdate) => {
      onUpdate?.(makeJob({ id: "e2", kind: "eval", status: "running" }));
      throw new ApiError(0, "e2", JOB_LOST, "lost track of job e2; it may still be running");
    });
    const cancel = vi.spyOn(api, "cancelJob").mockResolvedValue(makeJob({ id: "e2", status: "cancelled" }));
    const jobs = createJobs();
    jobs.evaluation.start({ dataset_file: "suite.yaml" });
    await vi.waitFor(() => expect(jobs.evaluation.getState()).toMatchObject({ running: false, lost: "e2" }));
    expect(jobs.evaluation.getState().error).toBe("lost track of job e2; it may still be running");
    expect(kept().evaluation?.id).toBe("e2"); // a reload tries again
    jobs.evaluation.cancelLost();
    expect(cancel).toHaveBeenCalledWith("e2");
    await vi.waitFor(() => expect(jobs.evaluation.getState()).toMatchObject({ lost: null, cancelled: true }));
  });
});
