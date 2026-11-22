import { useSyncExternalStore } from "react";

import { ApiError } from "../api/http";
import { lostJob, wasCancelled } from "../api/pollJob";
import { messageOf } from "../lib/format";

/** A task's state. `result` and `resultId` survive later runs; the rest describes the current
 *  or last run. */
export interface TaskState<A, P, R = unknown> {
  running: boolean;
  since: number | null; // Date.now() when it started, while it runs
  args: A | null; // what it was started with, while it runs
  progress: P | null;
  stopping: boolean; // Cancel was pressed: still running until the server says it stopped
  error: string | null;
  cancelled: boolean; // the last run ended cancelled, as asked
  lost: string | null; // the job the last run lost track of (it may still be running), until cancelled
  result: R | null; // the last run's result, kept while the next one runs
  resultId: string | null; // the id the work gave the run that made it (its job)
}

/** The hooks a task gives its work function. */
export interface TaskIO<P> {
  signal: AbortSignal;
  progress: (p: P) => void;
  /** Registers the server-side cancel (DELETE the job). A Cancel pressed earlier fires it as soon
   *  as it is registered. */
  cancelWith: (request: () => Promise<unknown>) => void;
  /** A job id to follow instead of starting a new job (resume after a reload). */
  resume: string | null;
  /** The run's job id, stored as `resultId` with its result. */
  identify: (id: string) => void;
  /** The run's real start (epoch ms) as the server reports it, so a resumed job's elapsed time
   *  counts from its queueing, not from the resume. */
  startedAt: (when: number) => void;
}

export interface Task<A, P, R> {
  getState: () => TaskState<A, P, R>;
  subscribe: (listener: () => void) => () => void;
  /** Listeners run on each result, before the task goes idle. */
  onDone: (listener: (result: R, args: A) => void) => () => void;
  /** No-op while a run is current (running or stopping): at most one job per task on the server. */
  start: (args: A) => void;
  /** Like start, following existing job `id`. */
  resume: (args: A, id: string) => void;
  /** Asks the server to stop the job. The task stays running (`stopping`) until the job ends,
   *  cancelled or, if it won the race, with its result. */
  cancel: () => void;
  /** Stops following without cancelling on the server (app teardown). Late answers are dropped. */
  abandon: () => void;
  /** Cancel the job the last run lost track of. */
  cancelLost: () => void;
}

/** A task with nothing running (its last result is kept apart). */
const IDLE = {
  running: false,
  since: null,
  args: null,
  progress: null,
  stopping: false,
  error: null,
  cancelled: false,
  lost: null,
};

/** 409 on cancel: the job already ended, and its own outcome is about to arrive. */
const alreadyFinished = (e: unknown) => e instanceof ApiError && e.status === 409;

/** An external store for one long-running task (App holds it, pages read it with `useTask`). */
export function createTask<A, P, R>(work: (args: A, io: TaskIO<P>) => Promise<R>): Task<A, P, R> {
  let state: TaskState<A, P, R> = { ...IDLE, result: null, resultId: null };
  let current: Run | null = null;
  let lostCancel: (() => Promise<unknown>) | null = null;
  const listeners = new Set<() => void>();
  const finishers = new Set<(result: R, args: A) => void>();
  const set = (patch: Partial<TaskState<A, P, R>>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };

  interface Run {
    id: string | null; // the job, once the work names it
    abort: AbortController;
    cancelRequest: (() => Promise<unknown>) | null;
    cancelPressed: boolean; // Cancel was pressed
    cancelSent: boolean; // the cancel request went out
  }

  const sendCancel = (thisRun: Run) => {
    if (!thisRun.cancelPressed || thisRun.cancelSent || !thisRun.cancelRequest) return;
    thisRun.cancelSent = true;
    thisRun.cancelRequest().catch((e: unknown) => {
      if (current !== thisRun || alreadyFinished(e)) return;
      // The cancel failed: the run goes on, and Cancel can be pressed again.
      thisRun.cancelPressed = thisRun.cancelSent = false;
      set({ stopping: false, error: `Could not cancel: ${messageOf(e)}` });
    });
  };

  const run = async (args: A, thisRun: Run, resume: string | null) => {
    let error: string | null = null;
    let cancelled = false;
    let lost: string | null = null;
    try {
      const result = await work(args, {
        signal: thisRun.abort.signal,
        progress: (p) => current === thisRun && set({ progress: p }),
        cancelWith: (request) => {
          thisRun.cancelRequest = request;
          sendCancel(thisRun);
        },
        resume,
        identify: (id) => {
          thisRun.id = id;
        },
        startedAt: (when) => current === thisRun && set({ since: when }),
      });
      if (current !== thisRun) return; // abandoned meanwhile
      set({ result, resultId: thisRun.id });
      // Result before listeners, so none sees an idle task without it. A throwing listener
      // becomes the task's error without stopping the others.
      for (const finish of finishers) {
        try {
          finish(result, args);
        } catch (e) {
          error ??= messageOf(e);
        }
      }
    } catch (e) {
      lost = lostJob(e);
      if (wasCancelled(e)) cancelled = true;
      else error = messageOf(e);
    } finally {
      // Invariant: every run settles, so the task can never stay running.
      if (current === thisRun) {
        current = null;
        lostCancel = lost ? thisRun.cancelRequest : null;
        set({ ...IDLE, error, cancelled, lost });
      }
    }
  };

  const begin = (args: A, resume: string | null) => {
    if (current) return;
    const thisRun: Run = {
      abort: new AbortController(),
      cancelRequest: null,
      cancelPressed: false,
      cancelSent: false,
      id: null,
    };
    current = thisRun;
    lostCancel = null;
    set({ ...IDLE, running: true, since: Date.now(), args });
    void run(args, thisRun, resume);
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onDone: (listener) => {
      finishers.add(listener);
      return () => finishers.delete(listener);
    },
    start: (args) => begin(args, null),
    resume: (args, id) => begin(args, id),
    cancel: () => {
      if (!current || current.cancelPressed) return;
      current.cancelPressed = true;
      set({ stopping: true, error: null });
      sendCancel(current);
    },
    cancelLost: () => {
      const request = lostCancel;
      if (!request) return;
      lostCancel = null;
      request().then(
        () => set({ lost: null, error: null, cancelled: true }),
        (e: unknown) => set({ lost: null, error: alreadyFinished(e) ? null : `Could not cancel: ${messageOf(e)}` }),
      );
    },
    abandon: () => {
      lostCancel = null; // the app is going away: nothing is offered to cancel any more
      if (!current) return;
      current.abort.abort();
      current = null;
      set(IDLE);
    },
  };
}

/** A task's state, re-rendering the caller as it changes. */
export function useTask<A, P, R>(task: Task<A, P, R>): TaskState<A, P, R> {
  return useSyncExternalStore(task.subscribe, task.getState);
}
