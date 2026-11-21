import { useSyncExternalStore } from "react";

import { ApiError } from "../api/http";
import { lostJob, wasCancelled } from "../api/pollJob";
import { messageOf } from "../lib/format";

/** A long piece of work as the pages see it: whether it runs, since when, with what, its latest
 *  progress report, whether it is being stopped, and how it last ended (failed, or cancelled). */
export interface TaskState<A, P, R = unknown> {
  running: boolean;
  since: number | null; // Date.now() when it started, while it runs
  args: A | null; // what it was started with, while it runs
  progress: P | null;
  stopping: boolean; // Cancel was pressed: still running until the server says it stopped
  error: string | null;
  errorCode: string | null; // the code of the ApiError the last run failed with, if it had one
  cancelled: boolean; // the last run ended cancelled, as asked
  lost: string | null; // the job the last run lost track of (it may still be running), until cancelled
  result: R | null; // the last run's result, kept while the next one runs
  resultId: string | null; // the id the work gave the run that made it (its job)
}

/** What the work is given: a signal that stops it following the job (the app is going away), a
 *  way to report progress, and a way to say how to cancel it on the server once it can be. */
export interface TaskIO<P> {
  signal: AbortSignal;
  progress: (p: P) => void;
  /** How to cancel this run (DELETE its job), known once the job is queued. Cancel calls it, at
   *  once or as soon as it is given; the work keeps going until it ends cancelled. */
  cancelWith: (request: () => Promise<unknown>) => void;
  /** The job to follow instead of starting one: a run a reload interrupted. */
  resume: string | null;
  /** Name this run (its job's id), to be kept with its result. */
  identify: (id: string) => void;
  /** When the run really started (a Date.now() time), as the server tells it: a resumed job
   *  started before this page did, and its time counts from then, not from the resume. */
  startedAt: (when: number) => void;
}

export interface Task<A, P, R> {
  getState: () => TaskState<A, P, R>;
  subscribe: (listener: () => void) => () => void;
  /** Called with each result, by whoever is listening when it arrives. */
  onDone: (listener: (result: R, args: A) => void) => () => void;
  /** Start, unless one is still running or stopping: one at a time, so neither a second click
   *  nor a click after Cancel can start a run beside one the server is still doing. */
  start: (args: A) => void;
  /** Follow job `id`, started before (a reload interrupted it), as if it had been started here. */
  resume: (args: A, id: string) => void;
  /** Ask the server to stop the run. It stays running ("stopping") until the job ends: then it
   *  is idle and `cancelled`, or, if it finished first, its result arrives as usual. */
  cancel: () => void;
  /** Stop following the run without asking the server (the app is going away): idle at once,
   *  and a late answer is dropped. */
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
  errorCode: null,
  cancelled: false,
  lost: null,
};

/** A cancel the server turned down because the job had already finished: not a failure, since
 *  the job's own end (done or failed) is about to be read. */
const alreadyFinished = (e: unknown) => e instanceof ApiError && e.status === 409;

/**
 * A store for one long task, held above the pages (in App) so it outlives the page that started
 * it: leaving and coming back finds it still running, with its progress, and its result still
 * arrives. Pages read it with `useTask`.
 */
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

  /** One run: its abort controller, how to cancel it, and whether that was asked. */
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
      // Still running, and not asked to stop after all: say why, and let Cancel be tried again.
      thisRun.cancelPressed = thisRun.cancelSent = false;
      set({ stopping: false, error: `Could not cancel: ${messageOf(e)}` });
    });
  };

  const run = async (args: A, thisRun: Run, resume: string | null) => {
    let error: string | null = null;
    let errorCode: string | null = null;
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
      // The result first, so listeners never see the task idle with no result yet. A listener
      // that throws is reported as the task's error, and the others still hear the result.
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
      else {
        error = messageOf(e);
        errorCode = e instanceof ApiError ? (e.code ?? null) : null;
      }
    } finally {
      // Always settle, so nothing can leave the task "running" with its button disabled for good.
      if (current === thisRun) {
        current = null;
        lostCancel = lost ? thisRun.cancelRequest : null;
        set({ ...IDLE, error, errorCode, cancelled, lost });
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
