/** Following a job on the server's queue (server/jobs.py), an extraction's or an evaluation's,
 *  from the answer that queued it to the result it ends with. */
import { apiFetch } from "./auth";
import { ApiError, isUnreachable, parse, pause, send } from "./http";
import type { JobStatus } from "./types";

export interface PollOptions {
  /** Give up after this long (the job is then asked to stop, so it does not run on unseen). */
  timeoutMs?: number;
  /** Stop following the job (the app is going away): the wait rejects at once. This does not
   *  cancel the job on the server; DELETE /api/jobs/{id} does (api.cancelJob). */
  signal?: AbortSignal;
}

/** How long a job is followed before it is given up on: an extraction (a cold scan takes about
 *  two minutes, with room for a queue), and an evaluation (each case can take minutes). */
export const EXTRACT_TIMEOUT_MS = 15 * 60_000;
export const EVAL_TIMEOUT_MS = 2 * 3_600_000;

/** The codes of the ApiErrors a followed job ends with, when it does not end with a result. */
export type JobErrorCode =
  | "job_cancelled" // cancelled, before it ran or while it ran
  | "job_lost" // the server could not be asked until the deadline: it may still run
  | "job_failed"
  | "job_timeout"
  | "job_without_result"
  | "job_gone"; // a job resumed by its id that the server no longer has (it restarted)

/** The code of the ApiError a job ends with when it was cancelled, before it ran or while it ran. */
export const JOB_CANCELLED = "job_cancelled" satisfies JobErrorCode;
/** The server could not be asked about the job until the deadline: it may still be running.
 *  The ApiError's detail is the job's id. */
export const JOB_LOST = "job_lost" satisfies JobErrorCode;

/** Whether a failure is a job that was cancelled (as asked), not one that went wrong. */
export const wasCancelled = (failure: unknown): boolean =>
  failure instanceof ApiError && failure.code === JOB_CANCELLED;

/** The id of a job we lost track of, if that is what the failure says. */
export const lostJob = (failure: unknown): string | null =>
  failure instanceof ApiError && failure.code === JOB_LOST && typeof failure.detail === "string"
    ? failure.detail
    : null;

const statusUrl = (id: string) => `/api/jobs/${encodeURIComponent(id)}`;

/** Ask the server to stop a job (DELETE /api/jobs/{id}): api.cancelJob, and a job given up on. */
export const cancelJob = (id: string) => send<JobStatus>("DELETE", statusUrl(id), undefined);

type JobAnswer<R> = { job: JobStatus<R>; status: number };
const readJob = <R>(res: Response) => parse<JobStatus<R>>(res).then((job) => ({ job, status: res.status }));

/** The job's status, once, trying again with backoff while the server cannot be reached. */
async function fetchJobStatus<R>(id: string, deadline: number, signal?: AbortSignal): Promise<JobAnswer<R>> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await apiFetch(statusUrl(id), { signal }).then((r) => readJob<R>(r));
    } catch (e) {
      if (!isUnreachable(e)) throw e;
      if (Date.now() > deadline)
        throw new ApiError(0, id, JOB_LOST, `lost track of job ${id}; it may still be running`);
      await pause(Math.min(500 * 2 ** attempt, 8_000), signal);
    }
  }
}

/** Poll until the job says how it ended; see pollJob. */
async function follow<R>(
  first: JobAnswer<R>,
  onUpdate: ((job: JobStatus<R>) => void) | undefined,
  { timeoutMs = EXTRACT_TIMEOUT_MS, signal }: PollOptions,
): Promise<R> {
  let { job, status } = first;
  // Counted from when the job was queued, by the server's own measure of its age (no clock of
  // the server's is compared with ours): a job resumed after a reload does not get a second
  // full wait.
  const deadline = Date.now() - ((job.waited_s || 0) + (job.elapsed_s || 0)) * 1000 + timeoutMs;
  for (let i = 0; ; i++) {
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
    if (Date.now() > deadline) {
      // Nobody is waiting for it any more: ask it to stop rather than let it run on unseen.
      const id = job.id;
      void Promise.resolve()
        .then(() => cancelJob(id))
        .catch(() => {});
      throw new ApiError(
        status,
        null,
        "job_timeout" satisfies JobErrorCode,
        `gave up waiting for job ${job.id} (still ${job.status})`,
      );
    }
    await pause(i < 4 ? 300 : 1000, signal);
    ({ job, status } = await fetchJobStatus<R>(job.id, deadline, signal));
  }
}

/**
 * Submit a job (`submit` gets the 202 that queues it) and poll it until it ends: quickly at
 * first, then once a second. `onUpdate` hears every status. A poll the server cannot answer is
 * tried again with backoff until the deadline, and then the job is lost (job_lost).
 *
 * Resolves with the job's result. A job that ends any other way rejects with an ApiError whose
 * code says how (JobErrorCode). A refused submission (400, 429) rejects with the server's own.
 */
export async function pollJob<R>(
  submit: (signal?: AbortSignal) => Promise<Response>,
  onUpdate?: (job: JobStatus<R>) => void,
  opts: PollOptions = {},
): Promise<R> {
  return follow(await submit(opts.signal).then((r) => readJob<R>(r)), onUpdate, opts);
}

/** Follow a job already on the queue (one started before a reload) as pollJob does. A job the
 *  server no longer knows is its 404. */
export async function followJob<R>(id: string, onUpdate?: (job: JobStatus<R>) => void, opts: PollOptions = {}) {
  // Until the first answer the job's age is unknown: this only bounds reaching the server.
  const reach = Date.now() + (opts.timeoutMs ?? EXTRACT_TIMEOUT_MS);
  return follow(await fetchJobStatus<R>(id, reach, opts.signal), onUpdate, opts);
}
