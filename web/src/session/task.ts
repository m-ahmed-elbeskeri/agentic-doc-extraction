import { useSyncExternalStore } from "react";

import { ApiError } from "@/api/client";
import { lostJob, wasCancelled } from "@/api/pollJob";
import { messageOf } from "@/lib/errors";

/** A task's state. `result`, `resultId` and `resultArgs` are the last result and stay while later runs
 *  go on; everything else is about the current run, or the last one once it has ended. */
export interface TaskState<A, P, R = unknown> {
  running: boolean;
  since: number | null; // when the run started (Date.now()), while it runs
  args: A | null; // the arguments the run was started with, while it runs
  jobId: string | null; // the job it follows, once the work names it, while it runs
  progress: P | null;
  stopping: boolean; // Cancel was pressed: still running until the server says it stopped
  error: string | null;
  errorCode: string | null; // the failure's ApiError code, if it had one ("job_gone", ...)
  cancelled: boolean; // the last run ended cancelled, as asked
  lost: string | null; // the job the last run lost track of (it may still be running), until cancelled
  result: R | null; // the last run's result, kept while the next one runs
  resultId: string | null; // the id the work gave the run that made it (its job)
  resultArgs: A | null; // what that run was started with
}

export interface TaskIO<P> {
  signal: AbortSignal;
  progress: (p: P) => void;
  /** Registers the server-side cancel; a Cancel pressed earlier fires it at once. */
  cancelWith: (request: () => Promise<unknown>) => void;
  /** A job id to follow instead of starting a new job (resume after a reload). */
  resume: string | null;
  identify: (id: string) => void;
  /** Server-reported start (epoch ms), so a resumed job's elapsed time counts from queueing. */
  startedAt: (when: number) => void;
  /** Says a file upload is being sent (true) or done (false). Only then may Cancel stop the request
   *  itself; any other submit is let through, and its job cancelled by id once the server names it. */
  uploading: (on: boolean) => void;
}

export interface Task<A, P, R> {
  getState: () => TaskState<A, P, R>;
  subscribe: (listener: () => void) => () => void;
  /** Calls `listener` with each result, before the task goes idle. */
  onDone: (listener: (result: R, args: A) => void) => () => void;
  /** Starts a run. Does nothing while one is current (running or stopping), so a task never has two
   *  jobs on the server. */
  start: (args: A) => void;
  resume: (args: A, id: string) => void;
  /** Stays running (`stopping`) until the job ends: cancelled or, if it won the race, with its result. */
  cancel: () => void;
  /** Stops following without cancelling on the server (app teardown). Late answers are dropped. */
  abandon: () => void;
  cancelLost: () => void;
}

const IDLE = {
  running: false,
  since: null,
  args: null,
  jobId: null,
  progress: null,
  stopping: false,
  error: null,
  errorCode: null,
  cancelled: false,
  lost: null,
};

/** 409 on cancel: the job already ended, and its own outcome is about to arrive. */
const alreadyFinished = (e: unknown) => e instanceof ApiError && e.status === 409;

export function createTask<A, P, R>(work: (args: A, io: TaskIO<P>) => Promise<R>): Task<A, P, R> {
  let state: TaskState<A, P, R> = { ...IDLE, result: null, resultId: null, resultArgs: null };
  let current: Run | null = null;
  let lostCancel: (() => Promise<unknown>) | null = null;
  let started = 0; // runs begun so far: an answer about an older run must not touch a newer one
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
    uploading: boolean; // a file is being sent, before the server has named a job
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
          if (current === thisRun && state.jobId !== id) set({ jobId: id });
        },
        startedAt: (when) => current === thisRun && set({ since: when }),
        uploading: (on) => {
          thisRun.uploading = on;
        },
      });
      if (current !== thisRun) return; // abandoned meanwhile
      set({ result, resultId: thisRun.id, resultArgs: args });
      // Result first, so no listener sees an idle task without it; a throwing listener becomes the error.
      for (const finish of finishers) {
        try {
          finish(result, args);
        } catch (e) {
          error ??= messageOf(e);
        }
      }
    } catch (e) {
      lost = lostJob(e);
      // Cancelled by the server, or stopped here before the server named a job (see cancel).
      if (wasCancelled(e) || (thisRun.cancelPressed && thisRun.abort.signal.aborted)) cancelled = true;
      else {
        error = messageOf(e);
        errorCode = e instanceof ApiError ? (e.code ?? null) : null;
      }
    } finally {
      // Invariant: every run settles, so the task can never stay running.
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
      uploading: false,
      id: null,
    };
    current = thisRun;
    started += 1;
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
      // A file still being uploaded is stopped where it is: the server has named no job, so there is
      // nothing to cancel there. (Should the server have queued it just as the upload ended, its answer
      // is lost with the request and that job runs on: a window of a few milliseconds.) Anything else is
      // let through, and the job cancelled by its id once the server names it (cancelWith), so a paid
      // evaluation is never left running behind a "cancelled".
      if (!current.cancelRequest && current.uploading) current.abort.abort();
      else sendCancel(current);
    },
    cancelLost: () => {
      const request = lostCancel;
      if (!request) return;
      lostCancel = null;
      // The cancel is for the run that lost its job. If another run has started by the time it is
      // answered, the state is that run's, so the answer changes nothing.
      const forRun = started;
      request().then(
        () => forRun === started && set({ lost: null, error: null, cancelled: true }),
        (e: unknown) =>
          forRun === started &&
          set({ lost: null, error: alreadyFinished(e) ? null : `Could not cancel: ${messageOf(e)}` }),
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

export function useTask<A, P, R>(task: Task<A, P, R>): TaskState<A, P, R> {
  return useSyncExternalStore(task.subscribe, task.getState);
}
