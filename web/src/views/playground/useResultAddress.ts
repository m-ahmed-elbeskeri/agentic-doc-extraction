/** The Playground's result and `?job=`: which result the page shows, in three cases (own, linked, a
 *  problem). Inside, it feeds resultAddress.ts's state machine what the page sees each render and
 *  carries out what it asks (write the URL, hand a linked job to the task); its six views stay here. */
import { useEffect, useLayoutEffect, useReducer } from "react";

import { queries } from "@/api/queries";
import type { ExtractResponse } from "@/api/types";
import { useApi } from "@/api/useApi";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { useJobs } from "@/session/jobs";
import { usePlaygroundStore } from "@/session/playgroundStore";

import type { ResultFacts } from "./resultAddress";
import { readFor, reduce, startState, step } from "./resultAddress";
import type { Extraction } from "./useExtraction";

/** What the page shows. */
export type Shown =
  /** The extraction task's run or result: its progress, Cancel and errors apply. */
  | { kind: "own"; result: ExtractResponse | null }
  /** A job the URL names that this tab did not run: its result once read. While it is being read,
   *  `result` is null; `waiting` says it is still running and will be followed once the user's own
   *  run ends. */
  | { kind: "linked"; job: string; result: ExtractResponse | null; waiting: boolean }
  /** A job the URL names that has no result to show, and why (failed, cancelled, gone, lost). */
  | { kind: "problem"; job: string; text: string };

export function useResultAddress(extraction: Extraction): Shown {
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
  // Committed whenever a fact changes (each is listed: `all` itself is a new object every render).
  const { following, resultId, resultFrom, ended } = all.task;
  useLayoutEffect(
    () => dispatch(all),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the facts `all` is made of, one by one
    [
      urlJob,
      all.task.running,
      following,
      resultId,
      resultFrom,
      ended.cancelled,
      ended.lost,
      ended.errorCode,
      ended.error,
      readJob,
      read.data,
      read.failure,
      read.stale,
    ],
  );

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
  switch (view.kind) {
    case "own":
    case "following":
      return { kind: "own", result: view.kind === "own" ? t.result : null };
    case "linked":
      return { kind: "linked", job: view.job, result: view.result, waiting: false };
    case "reading":
    case "waiting":
      return { kind: "linked", job: view.job, result: null, waiting: view.kind === "waiting" };
    case "ended":
      return { kind: "problem", job: view.job, text: view.problem };
  }
}
