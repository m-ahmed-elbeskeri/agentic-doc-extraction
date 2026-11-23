/**
 * Which result the Playground shows, as one state machine. `?job=<id>` in the URL is the one record of
 * the result shown, so a link, Back and a reload all work through it.
 *
 * What is shown (`view`), by what the URL names:
 *
 *   view        when                                               the page shows
 *   own         no job, or the job of the task's result            the task's run or result
 *   reading     another job (a link, Back), not read yet           "Reading job X" and a skeleton
 *   linked      it was read: done, with a result                   that result; nothing runs
 *   following   it was read still running, the task free           the task following it: progress, Cancel
 *   waiting     it was read still running, the task busy           "still running; followed when the
 *               with the user's own run                            current extraction ends"
 *   ended       it ended without a result: failed, cancelled,      why, in words
 *               gone from the server (404), or lost track of
 *
 * The transitions, in the order `step` checks them:
 *   - The task has a result the page has not dealt with (`seen`): its job goes in the URL (`write`)
 *     when the URL names no job, or names the job the result's run started from; a link opened
 *     mid-run is the user's choice and stays. With no job in the URL, the task's result is written
 *     back even when it is not new, so a reload or a copied link keeps it.
 *   - The URL names the task's result's job, or none: own.
 *   - The task is following the URL's job (or is about to): following. When that follow ends
 *     without a result, the task's outcome says why: ended.
 *   - The job was settled already (linked, ended): it stays so, read or not.
 *   - Waiting, and the task is free: following, once.
 *   - A read of it, current (not `stale`): its status decides linked, ended, waiting or following.
 *     A job is handed to the task at most once per page view, so a job that ends without a result
 *     can never be followed again and again.
 *   - Otherwise: reading.
 */
import { ApiError } from "@/api/client";
import { jobGoneText } from "@/api/pollJob";
import type { ExtractResponse, JobStatus } from "@/api/types";
import { messageOf } from "@/lib/errors";

export type ResultView =
  | { kind: "own" }
  | { kind: "reading"; job: string }
  | { kind: "linked"; job: string; result: ExtractResponse }
  | { kind: "following"; job: string }
  | { kind: "waiting"; job: string }
  | { kind: "ended"; job: string; problem: string };

export interface ResultState {
  view: ResultView;
  /** The task's last result the page has dealt with: written to the URL, or left to a link. */
  seen: string | null;
  /** Linked jobs handed to the task in this page view. */
  followed: readonly string[];
  /** A job to put in the URL now. */
  write: string | null;
  /** A job to hand to the task now. */
  follow: string | null;
}

/** What the page sees each render. */
export interface ResultFacts {
  urlJob: string | null;
  task: {
    running: boolean;
    following: string | null; // the job it follows, while it runs
    resultId: string | null; // the job of its last result
    resultFrom: string | null | undefined; // the URL's job when that run started (undefined: not known)
    /** How its last run ended without a result. */
    ended: { cancelled: boolean; lost: boolean; errorCode: string | null; error: string | null };
  };
  /** The URL's job as read from the server, when it is not the task's. */
  read: { job: string; status: JobStatus<ExtractResponse> | null; failure: unknown; stale: boolean } | null;
}

export const startState = (seen: string | null): ResultState => ({
  view: { kind: "own" },
  seen,
  followed: [],
  write: null,
  follow: null,
});

const isGone = (failure: unknown) => failure instanceof ApiError && failure.status === 404;

/** What a settled read says of the job, unless it is still running. */
function settled(job: string, status: JobStatus<ExtractResponse> | null, failure: unknown): ResultView | null {
  if (isGone(failure)) return { kind: "ended", job, problem: jobGoneText(job) };
  if (failure) {
    const why = messageOf(failure);
    return { kind: "ended", job, problem: `Could not read job ${job}: ${why}` };
  }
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

/** Why a followed job ended without a result, from the task's last run. */
function endedWhy(job: string, e: ResultFacts["task"]["ended"]): string {
  if (e.cancelled) return `Job ${job} was cancelled before it finished.`;
  if (e.lost) return `Lost track of job ${job}: it may still be running on the server.`;
  if (e.errorCode === "job_gone") return jobGoneText(job);
  if (e.errorCode === "job_failed") return `Job ${job} failed: ${e.error ?? "no reason given"}.`;
  if (e.error) return `Could not follow job ${job}: ${e.error}`;
  return `Job ${job} ended without a result.`;
}

/** Everything `step` decides before it needs the URL's job read from the server: either the next
 *  state, or the job to read and the state so far. */
function beforeRead(
  s: ResultState,
  f: Omit<ResultFacts, "read">,
): { next: ResultState } | { read: string; base: ResultState } {
  const { task } = f;
  const fresh = task.resultId !== null && task.resultId !== s.seen;
  const unchanged = f.urlJob === null || task.resultFrom === undefined || f.urlJob === task.resultFrom;
  // A write asked for stays asked for until the URL names it: the render that carries it out may be
  // a later one than the render that asked.
  const write =
    task.resultId !== null && (f.urlJob === null || (fresh && unchanged && f.urlJob !== task.resultId))
      ? task.resultId
      : s.write !== null && f.urlJob !== s.write
        ? s.write
        : null;
  const base = { ...s, seen: fresh ? task.resultId : s.seen, write, follow: null };
  const url = write ?? f.urlJob;
  if (url === null || url === task.resultId) return { next: { ...base, view: { kind: "own" } } };

  const was = s.view.kind !== "own" && s.view.job === url ? s.view : null;
  if (task.running && task.following === url) return { next: { ...base, view: { kind: "following", job: url } } };
  // Handed to the task, which has not started following it yet: still on its way.
  if (was?.kind === "following" && s.follow === url) return { next: { ...base, view: was, follow: url } };
  if (was?.kind === "following")
    return { next: { ...base, view: { kind: "ended", job: url, problem: endedWhy(url, task.ended) } } };
  if (was?.kind === "linked" || was?.kind === "ended") return { next: { ...base, view: was } };
  if (was?.kind === "waiting") return { next: task.running ? { ...base, view: was } : follow(base, url) };
  return { read: url, base };
}

/** Hands the URL's job to the task, at most once per page view. */
const follow = (base: ResultState, url: string): ResultState =>
  base.followed.includes(url)
    ? { ...base, view: { kind: "ended", job: url, problem: `Job ${url} stopped being followed while it ran.` } }
    : { ...base, view: { kind: "following", job: url }, follow: url, followed: [...base.followed, url] };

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
  const { task } = f;
  const read = f.read?.job === url && !f.read.stale ? f.read : null;
  if (!read) return { ...base, view: { kind: "reading", job: url } };
  const done = settled(url, read.status, read.failure);
  if (done) return { ...base, view: done };
  if (!read.status) return { ...base, view: { kind: "reading", job: url } };
  return task.running ? { ...base, view: { kind: "waiting", job: url } } : follow(base, url);
}

/** `step` as a reducer: the same state back when nothing changed, so React skips the render. */
export const reduce = (s: ResultState, f: ResultFacts): ResultState => {
  const next = step(s, f);
  return changed(s, next) ? next : s;
};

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
    a.seen !== b.seen ||
    a.write !== b.write ||
    a.follow !== b.follow ||
    a.followed.length !== b.followed.length
  );
}
