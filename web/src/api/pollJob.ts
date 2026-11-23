import { apiFetch } from "./auth";
import { ApiError, isUnreachable, parse, pause, send } from "./http";
import { READ_TIMEOUT_MS } from "./timeout";
import type { JobStatus } from "./types";

/** How long ago (ms) the server queued the job: its wait plus its run so far. */
export const jobAgeMs = (job: Pick<JobStatus, "waited_s" | "elapsed_s">): number =>
  ((job.waited_s || 0) + (job.elapsed_s || 0)) * 1000;

/** How long (ms) the job has run on the server; 0 while it waits in the queue. */
const runMs = (job: Pick<JobStatus, "status" | "elapsed_s">): number =>
  job.status === "queued" ? 0 : (job.elapsed_s || 0) * 1000;

export interface PollOptions {
  /** Stop following once the job has run this long (its time in the queue does not count): a
   *  JOB_LOST error. The job is never cancelled for it; the paid work may still finish. */
  timeoutMs?: number;
  /** Stop following (rejects at once). Does not cancel the job on the server. */
  signal?: AbortSignal;
}

/** Follow deadlines, of run time: a cold scan takes ~2 min; an eval case can take minutes. */
export const EXTRACT_TIMEOUT_MS = 15 * 60_000;
export const EVAL_TIMEOUT_MS = 2 * 3_600_000;

export type JobErrorCode =
  | "job_cancelled" // cancelled, before it ran or while it ran
  | "job_lost" // the server could not be asked until the deadline: it may still run
  | "job_failed"
  | "job_without_result"
  | "job_gone"; // a job the server no longer has (it restarted), found while following it

export const JOB_CANCELLED = "job_cancelled" satisfies JobErrorCode;

/** What the app says of a job the server no longer has: its queue is in memory, so a restart empties it. */
export const jobGoneText = (id: string): string => `Job ${id} is no longer on the server (it was restarted).`;
/** Unreachable until the deadline, or still running at it; the job may still run. detail = the job id. */
export const JOB_LOST = "job_lost" satisfies JobErrorCode;

const span = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

const lost = (status: number, id: string, message: string) => new ApiError(status, id, JOB_LOST, message);

export const wasCancelled = (failure: unknown): boolean =>
  failure instanceof ApiError && failure.code === JOB_CANCELLED;

export const lostJob = (failure: unknown): string | null =>
  failure instanceof ApiError && failure.code === JOB_LOST && typeof failure.detail === "string"
    ? failure.detail
    : null;

const statusUrl = (id: string) => `/api/jobs/${encodeURIComponent(id)}`;

export const cancelJob = (id: string) => send<JobStatus>("DELETE", statusUrl(id), undefined);

type JobAnswer<R> = { job: JobStatus<R>; status: number };
const readJob = <R>(res: Response) => parse<JobStatus<R>>(res).then((job) => ({ job, status: res.status }));

/** One status read, retried with backoff while the server is unreachable. */
async function fetchJobStatus<R>(id: string, deadline: number, signal?: AbortSignal): Promise<JobAnswer<R>> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await apiFetch(statusUrl(id), { signal }, { timeoutMs: READ_TIMEOUT_MS }).then((r) => readJob<R>(r));
    } catch (e) {
      if (!isUnreachable(e)) throw e;
      if (Date.now() > deadline) throw lost(0, id, `lost track of job ${id}; it may still be running`);
      await pause(Math.min(500 * 2 ** attempt, 8_000), signal);
    }
  }
}

/** How long to wait before the next status read. Quick at first (a short job ends in a second or
 *  two), once a second for the first minute, then every 5 s, as a long job gains nothing from being
 *  asked more often. In a tab out of sight, at least 10 s: nobody is watching its progress. */
export function pollDelay(polls: number, followingMs: number, hidden: boolean): number {
  const delay = polls < 4 ? 300 : followingMs < 60_000 ? 1000 : 5000;
  return hidden ? Math.max(delay, 10_000) : delay;
}

const tabHidden = () => typeof document !== "undefined" && document.hidden;

async function follow<R>(
  first: JobAnswer<R>,
  onUpdate: ((job: JobStatus<R>) => void) | undefined,
  { timeoutMs = EXTRACT_TIMEOUT_MS, signal }: PollOptions,
): Promise<R> {
  let { job, status } = first;
  const since = Date.now();
  for (let i = 0; ; i++) {
    // From the job's run time on the server, not clock comparison, so a resumed job gets no second
    // full wait; a queued job's clock has not started, so its wait bounds only reaching the server.
    const deadline = Date.now() - runMs(job) + timeoutMs;
    onUpdate?.(job);
    switch (job.status) {
      case "done":
        if (job.result !== undefined) return job.result;
        throw new ApiError(
          status,
          null,
          "job_without_result" satisfies JobErrorCode,
          "the job finished without a result",
        );
      case "failed":
        throw new ApiError(status, job.error, "job_failed" satisfies JobErrorCode, job.error ?? "the job failed");
      case "cancelled":
        throw new ApiError(status, job.error, JOB_CANCELLED, job.error ?? "cancelled");
    }
    // Only stop following: cancelling would throw away the model calls paid for so far.
    if (job.status === "running" && runMs(job) > timeoutMs)
      throw lost(
        status,
        job.id,
        `stopped following job ${job.id} after ${span(timeoutMs)} of running; it may still be running`,
      );
    await pause(pollDelay(i, Date.now() - since, tabHidden()), signal);
    ({ job, status } = await fetchJobStatus<R>(job.id, deadline, signal));
  }
}

/** `submit` gets the 202. Ends without a result reject with a JobErrorCode ApiError; a refused
 *  submission (400, 429) with the server's own. */
export async function pollJob<R>(
  submit: (signal?: AbortSignal) => Promise<Response>,
  onUpdate?: (job: JobStatus<R>) => void,
  opts: PollOptions = {},
): Promise<R> {
  return follow(await submit(opts.signal).then((r) => readJob<R>(r)), onUpdate, opts);
}

/** pollJob for an already queued job (resume after a reload); an unknown job is a 404. */
export async function followJob<R>(id: string, onUpdate?: (job: JobStatus<R>) => void, opts: PollOptions = {}) {
  // The job's age is unknown until the first answer: this bounds only reaching the server.
  const reach = Date.now() + (opts.timeoutMs ?? EXTRACT_TIMEOUT_MS);
  return follow(await fetchJobStatus<R>(id, reach, opts.signal), onUpdate, opts);
}
