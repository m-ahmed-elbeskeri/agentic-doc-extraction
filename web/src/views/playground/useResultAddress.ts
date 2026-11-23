/** The Playground's result and `?job=`: feeds resultAddress.ts's state machine what the page sees each
 *  render, and carries out what it asks (write the URL, hand a linked job to the task). */
import { useEffect, useState } from "react";

import { queries } from "@/api/queries";
import type { ExtractResponse } from "@/api/types";
import { useApi } from "@/api/useApi";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { useJobs } from "@/session/jobs";
import { usePlaygroundStore } from "@/session/playgroundStore";

import type { ResultFacts, ResultView } from "./resultAddress";
import { changed, startState, step } from "./resultAddress";
import type { Extraction } from "./useExtraction";

export interface ShownResult {
  /** What is shown (resultAddress.ts lists the cases). */
  view: ResultView;
  /** The result on the page: the task's own, or a linked job's. */
  result: ExtractResponse | null;
  /** Whether the task's run is what the page shows: its progress, Cancel and errors apply. */
  taskShown: boolean;
}

export function useResultAddress(extraction: Extraction): ShownResult {
  const store = usePlaygroundStore();
  const { extraction: task } = useJobs();
  const urlJob = useHashParams().get("job");
  const t = extraction.task;
  const [state, setState] = useState(() => startState(store.seenResult()));
  const seen: ResultFacts = {
    urlJob,
    task: {
      running: t.running,
      following: t.running ? t.jobId : null,
      resultId: t.resultId,
      resultFrom: t.resultArgs ? t.resultArgs.from : null,
      ended: { cancelled: t.cancelled, lost: t.lost !== null, errorCode: t.errorCode, error: t.error },
    },
    read: null,
  };
  // The URL's job is read from the server only while the machine waits for that read.
  const before = step(state, seen);
  const linkedJob = before.view.kind === "reading" ? before.view.job : null;
  const read = useApi(linkedJob ? queries.extractionJob(linkedJob) : null);
  // Stepped while rendering (adjusting state as its inputs change), so no frame shows an old view.
  const next = linkedJob
    ? step(state, { ...seen, read: { job: linkedJob, status: read.data, failure: read.failure, stale: read.stale } })
    : before;
  if (changed(state, next)) setState(next);

  useEffect(() => {
    if (next.seen) store.markSeen(next.seen);
  }, [store, next.seen]);
  useEffect(() => {
    if (next.write) writeParams({ job: next.write });
  }, [next.write]);
  // A job handed over waits until the task is free (a resume while it runs is ignored).
  useEffect(() => {
    if (next.follow && !t.running) task.resume({ opts: {}, strategy: null, from: next.follow }, next.follow);
  }, [next.follow, t.running, task]);

  const { view } = next;
  return {
    view,
    result: view.kind === "own" ? t.result : view.kind === "linked" ? view.result : null,
    taskShown: view.kind === "own" || view.kind === "following",
  };
}
