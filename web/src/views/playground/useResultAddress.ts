/** The Playground's result and `?job=`: which result the page shows, in three cases (this tab's
 *  run, a linked job, a problem). Inside, it feeds resultAddress.ts's state machine what the page sees each render and
 *  carries out what it asks (write the URL, hand a linked job to the task); its six views stay here. */
import { useEffect, useLayoutEffect, useReducer } from "react";

import { queries } from "@/api/queries";
import type { ExtractResponse } from "@/api/types";
import { useApi } from "@/api/useApi";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { useJobs } from "@/session/jobs";
import { usePlaygroundStore } from "@/session/playgroundStore";

import type { ResultFacts, ResultState } from "./resultAddress";
import { changed, readFor, startState, step } from "./resultAddress";
import type { Extraction } from "./useExtraction";

/** What the page shows. */
export type Shown =
  /** The extraction task's run or result, in this tab: its progress, Cancel and errors apply. */
  | { kind: "thisTabsRun"; result: ExtractResponse | null }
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
  // The machine's state as last committed. Its reducer is `step` itself, given the facts of a render;
  // it hands back the same state when nothing changed, so React then skips the render.
  const [committed, takeStep] = useReducer(
    (state: ResultState, seen: ResultFacts) => {
      const stepped = step(state, seen);
      return changed(state, stepped) ? stepped : state;
    },
    store.lastHandledResult(),
    startState,
  );
  const facts: Omit<ResultFacts, "read"> = {
    urlJob,
    task: {
      running: t.running,
      followedJob: t.running ? t.jobId : null,
      resultJob: t.resultId,
      resultStartedFrom: t.resultArgs ? t.resultArgs.from : null,
      ended: { cancelled: t.cancelled, lost: t.lost !== null, errorCode: t.errorCode, error: t.error },
    },
  };
  // The URL's job is read from the server only while the machine needs it.
  const readJob = readFor(committed, facts);
  const read = useApi(readJob ? queries.extractionJob(readJob) : null);
  const all: ResultFacts = {
    ...facts,
    read: readJob ? { job: readJob, status: read.data, failure: read.failure, stale: read.stale } : null,
  };
  // This render shows the step from what was committed, so no frame shows an old view; the same step
  // is then committed. Every fact goes in as one object, so none can be left out, and it is committed
  // after every render: the reducer hands back the same state when nothing changed, so that costs
  // one comparison, not a render.
  const next = step(committed, all);
  useLayoutEffect(() => takeStep(all));

  useEffect(() => {
    if (next.handledResult) store.markResultHandled(next.handledResult);
  }, [store, next.handledResult]);
  useEffect(() => {
    if (next.pendingUrlWrite) writeParams({ job: next.pendingUrlWrite });
  }, [next.pendingUrlWrite]);
  // A job handed over waits until the task is free (a resume while it runs is ignored).
  useEffect(() => {
    if (next.handOff && !t.running) task.resume({ opts: {}, strategy: null, from: next.handOff }, next.handOff);
  }, [next.handOff, t.running, task]);

  const { view } = next;
  switch (view.kind) {
    case "thisTabsRun":
    case "followedByTask":
      return { kind: "thisTabsRun", result: view.kind === "thisTabsRun" ? t.result : null };
    case "linked":
      return { kind: "linked", job: view.job, result: view.result, waiting: false };
    case "reading":
    case "waiting":
      return { kind: "linked", job: view.job, result: null, waiting: view.kind === "waiting" };
    case "ended":
      return { kind: "problem", job: view.job, text: view.problem };
  }
}
