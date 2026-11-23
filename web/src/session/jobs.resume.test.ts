import { describe, expect, it, vi } from "vitest";

import { api, ApiError } from "@/api/client";
import { JOB_LOST } from "@/api/pollJob";
import type { JobStatus } from "@/api/types";
import { makeExtract, makeJob } from "@/test/fixtures";

import { createJobs } from "./jobs";

const kept = () =>
  (JSON.parse(sessionStorage.getItem("agx.jobs") ?? "{}") as { value?: Record<string, { id: string }> }).value ?? {};
/** What an earlier page kept for a reload, as it keeps it. */
const keep = (value: unknown, version = 1) => sessionStorage.setItem("agx.jobs", JSON.stringify({ version, value }));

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
    keep({ extraction: { id: "x1", args: { opts: { sample: "a.pdf" }, strategy: "rules" } } });
    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract({ run_id: "r1" }));
    const jobs = createJobs();
    jobs.resumeFollowed();
    expect(jobs.extraction.getState()).toMatchObject({ running: true, args: { strategy: "rules" } });
    expect(follow.mock.calls[0]?.[0]).toBe("x1");
    await vi.waitFor(() => expect(jobs.extraction.getState()).toMatchObject({ resultId: "x1" }));
    expect(jobs.extraction.getState().result?.run_id).toBe("r1");
  });

  it("times a resumed job from when the server says it started, not from the reload", async () => {
    keep({ extraction: { id: "x1", args: { opts: { sample: "a.pdf" }, strategy: "rules" } } });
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

  it("reads what it kept once, not on every progress update, and still keeps each new job", () => {
    keep({ evaluation: { id: "e1", args: { dataset_file: "suite.yaml" } } });
    let update!: (job: JobStatus) => void;
    vi.spyOn(api, "extractJob").mockImplementation((_opts, onUpdate) => {
      update = (job) => onUpdate?.(job);
      return new Promise(() => {});
    });
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const jobs = createJobs();
    jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" });
    for (let t = 1; t <= 5; t++) update(makeJob({ id: "x1", status: "running", elapsed_s: t }));
    expect(getItem.mock.calls.filter(([key]) => key === "agx.jobs")).toHaveLength(1);
    getItem.mockRestore();
    // What was kept before stays alongside the new job.
    expect(kept()).toMatchObject({ extraction: { id: "x1" }, evaluation: { id: "e1" } });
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
    keep({ evaluation: { id: "e1", args: {} } });
    vi.spyOn(api, "followEvalJob").mockRejectedValue(new ApiError(404, "unknown job"));
    const jobs = createJobs();
    jobs.resumeFollowed();
    await vi.waitFor(() =>
      expect(jobs.evaluation.getState().error).toBe("Job e1 is no longer on the server (it was restarted)."),
    );
    expect(kept().evaluation).toBeUndefined();
  });

  it("says the same of a job started in this tab that the server loses while it runs", async () => {
    vi.spyOn(api, "extractJob").mockImplementation(async (_opts, onUpdate) => {
      onUpdate?.(makeJob({ id: "x9", status: "running" }));
      throw new ApiError(404, "unknown job"); // the next status read: the server restarted
    });
    const jobs = createJobs();
    jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" });
    await vi.waitFor(() =>
      expect(jobs.extraction.getState()).toMatchObject({
        errorCode: "job_gone",
        error: "Job x9 is no longer on the server (it was restarted).",
      }),
    );
  });

  it("drops what it kept when it is not as this app keeps it (an older app's, or edited), without failing", () => {
    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract());
    for (const bad of [
      () => keep({ extraction: { id: "x1", args: {} } }, 0), // another version
      () => keep({ extraction: { id: 7, args: {} } }), // not a job id
      () => keep({ extraction: "x1" }),
      () => sessionStorage.setItem("agx.jobs", JSON.stringify({ extraction: { id: "x1", args: {} } })), // no version
      () => sessionStorage.setItem("agx.jobs", "{not json"),
    ]) {
      bad();
      const jobs = createJobs();
      expect(() => jobs.resumeFollowed()).not.toThrow();
      expect(jobs.extraction.getState().running).toBe(false);
      expect(sessionStorage.getItem("agx.jobs")).toBeNull();
      sessionStorage.clear();
    }
    expect(follow).not.toHaveBeenCalled();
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
