/**
 * Which result the Playground shows, as one state machine. `?job=<id>` in the URL is the one record of
 * the result shown, so a link, Back and a reload all work through it.
 *
 * What is shown (`view`), by what the URL names:
 *
 *   view            when                                           the page shows
 *   thisTabsRun     no job, or the job of the task's last result   the task's run or result
 *   reading         another job (a link, Back), not read yet       "Reading job X" and a skeleton
 *   linked          it was read: done, with a result               that result; nothing runs
 *   followedByTask  it was read still running, the task free       the task following it: progress, Cancel
 *   waiting         it was read still running, the task busy       "still running; followed when the
 *                   with the user's own run                        current extraction ends"
 *   ended           it ended without a result: failed, cancelled,  why, in words
 *                   gone from the server (404), or lost track of
 *
 * The transitions, in the order `step` checks them:
 *   - The task has a result the page has not handled yet (`handledResult`): its job goes in the URL
 *     (`pendingUrlWrite`) when the URL names no job, or names the job the result's run started
 *     from. A link opened mid-run is the user's choice and stays. With no job in the URL, the task's
 *     result is written back even when it is not new, so a reload or a copied link keeps it.
 *   - The URL names the task's result's job, or none: thisTabsRun.
 *   - The task is following the URL's job (or is about to): followedByTask. When that follow ends
 *     without a result, the task's outcome says why: ended.
 *   - The job was settled already (linked, ended): it stays so, read or not.
 *   - Waiting, and the task is free: followedByTask.
 *   - A read of it, current (not `stale`): its status decides linked, ended, waiting or
 *     followedByTask. A job is handed to the task at most once per page view (`handedOff`), so a job
 *     that ends without a result can never be followed again and again.
 *   - Otherwise: reading.
 */
import { ApiError } from "@/api/client";
import { jobGoneText } from "@/api/pollJob";
import type { ExtractResponse, JobStatus } from "@/api/types";
import { messageOf } from "@/lib/errors";

export type ResultView =
  | { kind: "thisTabsRun" }
  | { kind: "reading"; job: string }
  | { kind: "linked"; job: string; result: ExtractResponse }
  | { kind: "followedByTask"; job: string }
  | { kind: "waiting"; job: string }
  | { kind: "ended"; job: string; problem: string };

export interface ResultState {
  view: ResultView;
  /** The job of the task's last result the page has handled: written to the URL, or left out
   *  because a link opened meanwhile named another job. A newer result is still to be handled. */
  handledResult: string | null;
  /** Linked jobs handed to the task in this page view. */
  handedOff: readonly string[];
  /** A job to put in the URL now. It stays asked for until the URL names it. */
  pendingUrlWrite: string | null;
  /** A job to hand to the task now; it waits until the task is free. */
  handOff: string | null;
}

/** What the page sees each render. */
export interface ResultFacts {
  urlJob: string | null;
  task: {
    running: boolean;
    followedJob: string | null; // the job it follows, while it runs
    resultJob: string | null; // the job of its last result
    resultStartedFrom: string | null | undefined; // the URL's job when that run started (undefined: not known)
    /** How its last run ended without a result. */
    ended: { cancelled: boolean; lost: boolean; errorCode: string | null; error: string | null };
  };
  /** The URL's job as read from the server, when it is not the task's. */
  read: { job: string; status: JobStatus<ExtractResponse> | null; failure: unknown; stale: boolean } | null;
}

export const startState = (handledResult: string | null): ResultState => ({
  view: { kind: "thisTabsRun" },
  handledResult,
  handedOff: [],
  pendingUrlWrite: null,
  handOff: null,
});

const isGone = (failure: unknown) => failure instanceof ApiError && failure.status === 404;

/** What a settled read says of the job, unless it is still running. */
function readOutcome(job: string, status: JobStatus<ExtractResponse> | null, failure: unknown): ResultView | null {
  if (isGone(failure)) return { kind: "ended", job, problem: jobGoneText(job) };
  if (failure) return { kind: "ended", job, problem: `Could not read job ${job}: ${messageOf(failure)}` };
  if (!status) return null;
  switch (status.status) {
    case "done":
      return status.result
        ? { kind: "linked", job, result: status.result }
        : { kind: "ended", job, problem: `Job ${job} finished without a result.` };
    case "failed":
      return { kind: "ended", job, problem: `Job ${job} failed: ${status.error ?? "no reason given"}.` };
    case "cancelled":
      return { kind: "ended", job, problem: `Job ${job} was cancelled before it finished.` };
    default:
      return null; // queued or running
  }
}

/** Why a job the task followed ended without a result, from the task's last run. */
function whyFollowEnded(job: string, e: ResultFacts["task"]["ended"]): string {
  if (e.cancelled) return `Job ${job} was cancelled before it finished.`;
  if (e.lost) return `Lost track of job ${job}: it may still be running on the server.`;
  if (e.errorCode === "job_gone") return jobGoneText(job);
  if (e.errorCode === "job_failed") return `Job ${job} failed: ${e.error ?? "no reason given"}.`;
  if (e.error) return `Could not follow job ${job}: ${e.error}`;
  return `Job ${job} ended without a result.`;
}

/** Hands the URL's job to the task, at most once per page view. */
const handOffToTask = (base: ResultState, job: string): ResultState =>
  base.handedOff.includes(job)
    ? { ...base, view: { kind: "ended", job, problem: `Job ${job} stopped being followed while it ran.` } }
    : { ...base, view: { kind: "followedByTask", job }, handOff: job, handedOff: [...base.handedOff, job] };

/** Everything `step` decides before it needs the URL's job read from the server: either the next
 *  state, or the job to read and the state so far. */
function beforeRead(
  s: ResultState,
  f: Omit<ResultFacts, "read">,
): { next: ResultState } | { read: string; base: ResultState } {
  const { task } = f;
  const newResult = task.resultJob !== null && task.resultJob !== s.handledResult;
  const urlAsWhenStarted =
    f.urlJob === null || task.resultStartedFrom === undefined || f.urlJob === task.resultStartedFrom;
  // A write stays asked for until the URL names it: the render that carries it out may come later
  // than the render that asked.
  const pendingUrlWrite =
    task.resultJob !== null && (f.urlJob === null || (newResult && urlAsWhenStarted && f.urlJob !== task.resultJob))
      ? task.resultJob
      : s.pendingUrlWrite !== null && f.urlJob !== s.pendingUrlWrite
        ? s.pendingUrlWrite
        : null;
  const base: ResultState = {
    ...s,
    handledResult: newResult ? task.resultJob : s.handledResult,
    pendingUrlWrite,
    handOff: null,
  };
  const url = pendingUrlWrite ?? f.urlJob;
  if (url === null || url === task.resultJob) return { next: { ...base, view: { kind: "thisTabsRun" } } };

  const before = s.view.kind !== "thisTabsRun" && s.view.job === url ? s.view : null;
  if (task.running && task.followedJob === url)
    return { next: { ...base, view: { kind: "followedByTask", job: url } } };
  // Handed to the task, which has not started following it yet: still on its way.
  if (before?.kind === "followedByTask" && s.handOff === url) return { next: { ...base, view: before, handOff: url } };
  if (before?.kind === "followedByTask")
    return { next: { ...base, view: { kind: "ended", job: url, problem: whyFollowEnded(url, task.ended) } } };
  if (before?.kind === "linked" || before?.kind === "ended") return { next: { ...base, view: before } };
  if (before?.kind === "waiting") return { next: task.running ? { ...base, view: before } : handOffToTask(base, url) };
  return { read: url, base };
}

/** The job the page must read from the server to take its next step, if any. */
export function readFor(s: ResultState, f: Omit<ResultFacts, "read">): string | null {
  const before = beforeRead(s, f);
  return "read" in before ? before.read : null;
}

/** The next state for what the page now sees; calling it again with the same facts changes nothing. */
export function step(s: ResultState, f: ResultFacts): ResultState {
  const before = beforeRead(s, f);
  if ("next" in before) return before.next;
  const { read: url, base } = before;
  const read = f.read?.job === url && !f.read.stale ? f.read : null;
  if (!read) return { ...base, view: { kind: "reading", job: url } };
  const outcome = readOutcome(url, read.status, read.failure);
  if (outcome) return { ...base, view: outcome };
  if (!read.status) return { ...base, view: { kind: "reading", job: url } };
  return f.task.running ? { ...base, view: { kind: "waiting", job: url } } : handOffToTask(base, url);
}

/** Whether two states differ in anything the page or its effects use. */
export function changed(a: ResultState, b: ResultState): boolean {
  const view = (v: ResultView) => [
    v.kind,
    "job" in v ? v.job : null,
    "result" in v ? v.result : null,
    "problem" in v ? v.problem : null,
  ];
  const va = view(a.view);
  const vb = view(b.view);
  return (
    va.some((x, i) => x !== vb[i]) ||
    a.handledResult !== b.handledResult ||
    a.pendingUrlWrite !== b.pendingUrlWrite ||
    a.handOff !== b.handOff ||
    a.handedOff.length !== b.handedOff.length
  );
}
