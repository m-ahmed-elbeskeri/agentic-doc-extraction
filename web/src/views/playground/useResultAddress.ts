/** The Playground's `?job=`: which result the page shows, and the one URL write. resultAddress.ts
 *  has the rules; this hook applies them and reads a linked job from the server. */
import { useEffect } from "react";

import { ApiError } from "@/api/client";
import { queries } from "@/api/queries";
import type { ExtractResponse, JobStatus } from "@/api/types";
import { useApi } from "@/api/useApi";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { messageOf } from "@/lib/errors";
import { usePlaygroundStore } from "@/session/playgroundStore";

import { planAddress } from "./resultAddress";
import type { Extraction } from "./useExtraction";

export interface ShownResult {
  /** The result on the page: the task's own, or a linked job's once read. */
  result: ExtractResponse | null;
  /** Whether it is the task's: its progress, Cancel and errors are about what is shown. */
  own: boolean;
  /** A linked job not shown (yet): still being read, or why it cannot be. */
  linked: { job: string; problem: string | null } | null;
}

/** Why a linked job has no result to show, or null while it is read or running. */
function problemOf(job: string, status: JobStatus<ExtractResponse> | null, failure: unknown): string | null {
  if (failure instanceof ApiError && failure.status === 404)
    return `Job ${job} is no longer on the server (it was restarted).`;
  if (failure) return `Could not read job ${job}: ${messageOf(failure)}`;
  if (status?.status === "failed") return `Job ${job} failed: ${status.error ?? "no reason given"}.`;
  if (status?.status === "cancelled") return `Job ${job} was cancelled before it finished.`;
  if (status?.status === "done" && !status.result) return `Job ${job} finished without a result.`;
  return null;
}

export function useResultAddress(extraction: Extraction): ShownResult {
  const store = usePlaygroundStore();
  const urlJob = useHashParams().get("job");
  const { task } = extraction;
  const plan = planAddress({
    urlJob,
    following: task.running ? task.jobId : null,
    resultId: task.resultId,
    resultFrom: task.resultArgs ? task.resultArgs.from : null,
    seen: store.seenResult(),
  });
  useEffect(() => {
    if (plan.seen) store.markSeen(plan.seen);
    if (plan.write) writeParams({ job: plan.write });
  }, [store, plan.seen, plan.write]);

  const read = useApi(plan.show ? queries.extractionJob(plan.show) : null);
  const status = read.data;
  // A linked job still running is followed by the task, so its progress shows and Cancel works.
  const stillRunning = status?.status === "queued" || status?.status === "running";
  const { resume } = extraction;
  useEffect(() => {
    if (plan.show && stillRunning && !task.running) resume(plan.show);
  }, [plan.show, stillRunning, task.running, resume]);

  if (!plan.show) return { result: task.result, own: true, linked: null };
  const result = status?.status === "done" ? (status.result ?? null) : null;
  return {
    result,
    own: false,
    linked: result ? null : { job: plan.show, problem: problemOf(plan.show, status, read.failure) },
  };
}
