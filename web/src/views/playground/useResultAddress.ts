/** The Playground's result and `?job=`: feeds resultAddress.ts's state machine what the page sees each
 *  render, and carries out what it asks (write the URL, hand a linked job to the task). */
import { useEffect, useLayoutEffect, useReducer } from "react";

import { queries } from "@/api/queries";
import type { ExtractResponse } from "@/api/types";
import { useApi } from "@/api/useApi";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { useJobs } from "@/session/jobs";
import { usePlaygroundStore } from "@/session/playgroundStore";

import type { ResultFacts, ResultView } from "./resultAddress";
import { readFor, reduce, startState, step } from "./resultAddress";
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
  // The machine's state: `reduce` (resultAddress.ts) takes each render's facts in after it commits.
  const [state, dispatch] = useReducer(reduce, store.seenResult(), startState);
  const facts: Omit<ResultFacts, "read"> = {
    urlJob,
    task: {
      running: t.running,
      following: t.running ? t.jobId : null,
      resultId: t.resultId,
      resultFrom: t.resultArgs ? t.resultArgs.from : null,
      ended: { cancelled: t.cancelled, lost: t.lost !== null, errorCode: t.errorCode, error: t.error },
    },
  };
  // The URL's job is read from the server only while the machine needs it.
  const readJob = readFor(state, facts);
  const read = useApi(readJob ? queries.extractionJob(readJob) : null);
  const all: ResultFacts = {
    ...facts,
    read: readJob ? { job: readJob, status: read.data, failure: read.failure, stale: read.stale } : null,
  };
  // What this render shows is the step from the committed state, so no frame shows an old view; the
  // reducer then commits the same step (and React skips the render when nothing changed).
  const next = step(state, all);
  useLayoutEffect(() => dispatch(all));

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
