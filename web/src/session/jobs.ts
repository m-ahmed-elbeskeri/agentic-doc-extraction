import { createContext, useContext } from "react";

import { invalidate } from "../api/cache";
import type { EvalRequest, ExtractOptions } from "../api/client";
import { api, ApiError } from "../api/client";
import { lostJob } from "../api/pollJob";
import { queries } from "../api/queries";
import type { EvalResult, ExtractResponse, JobStatus, Strategy } from "../api/types";
import { readSession, writeSession } from "../lib/storage";
import { STORAGE_KEYS } from "../lib/storageKeys";
import type { Task, TaskIO } from "./task";
import { createTask } from "./task";

/** What an extraction was started with: the request, and the strategy to draw while it runs. */
export interface ExtractionArgs {
  opts: ExtractOptions;
  /** The profile's strategy, for showing what runs; null for a job reopened by its id (from the
   *  URL), whose settings are its own: its updates name its profile. */
  strategy: Strategy | null;
}

type Kind = "extraction" | "evaluation";

/** The jobs being followed, kept for this tab, so a reload picks them up again. An uploaded file
 *  cannot be kept, and need not be: a job already queued has it. */
const FOLLOWED = STORAGE_KEYS.jobs;
type FollowedJobs = Partial<Record<Kind, { id: string; args: unknown }>>;
const followedJobs = (): FollowedJobs => readSession<FollowedJobs>(FOLLOWED) ?? {};
const rememberJob = (kind: Kind, entry: { id: string; args: unknown } | undefined) =>
  writeSession(FOLLOWED, { ...followedJobs(), [kind]: entry });

export interface Jobs {
  extraction: Task<ExtractionArgs, JobStatus, ExtractResponse>;
  evaluation: Task<EvalRequest, JobStatus, EvalResult>;
  /** Follow again the jobs a reload interrupted (App, once it renders). */
  resumeFollowed: () => void;
  /** Stop following everything (the app is going away); the server's jobs are left to finish. */
  dispose: () => void;
}

/** Follow one job for a task: each summary is its progress, the job's id is how Cancel stops it
 *  and what a reload resumes, and a job that ends (or that the server no longer knows) is
 *  forgotten. One the app lost track of, or that a reload interrupts, is kept to resume. */
function following<R>(
  kind: Kind,
  args: unknown,
  io: TaskIO<JobStatus>,
  start: (onUpdate: (job: JobStatus) => void) => Promise<R>,
  /** Follow a job queued before (a reload interrupted it) to its result, as `start` does. */
  resume: (id: string, onUpdate: (job: JobStatus) => void, signal: AbortSignal) => Promise<R>,
): Promise<R> {
  let timed = !io.resume; // a job started here started when the task did
  const onUpdate = (job: JobStatus) => {
    io.identify(job.id);
    if (!timed) {
      // A resumed job: its start, as the server counts it (queued, then running).
      timed = true;
      io.startedAt(Date.now() - (job.waited_s + (job.elapsed_s ?? 0)) * 1000);
    }
    if (followedJobs()[kind]?.id !== job.id) rememberJob(kind, { id: job.id, args });
    io.cancelWith(() => api.cancelJob(job.id));
    io.progress(job);
  };
  if (io.resume) {
    const id = io.resume;
    io.identify(id);
    io.cancelWith(() => api.cancelJob(id));
  }
  const work = io.resume ? resume(io.resume, onUpdate, io.signal) : start(onUpdate);
  return work.then(
    (result) => {
      rememberJob(kind, undefined);
      return result;
    },
    (e: unknown) => {
      const ended = !io.signal.aborted && lostJob(e) === null;
      if (ended) rememberJob(kind, undefined);
      if (io.resume && e instanceof ApiError && e.status === 404)
        throw new ApiError(
          404,
          e.detail,
          "job_gone",
          `Job ${io.resume} is no longer on the server (it was restarted).`,
        );
      throw e;
    },
  );
}

/** An extraction's request, as it can be kept (without the file itself). */
const keptArgs = ({ opts, strategy }: ExtractionArgs): ExtractionArgs => ({
  opts: { ...opts, file: undefined },
  strategy,
});

/** The app's long-running work. The extraction task keeps its last result, and the id of the
 *  job that made it, which can fetch it again after a reload. */
export function createJobs(): Jobs {
  const extraction = createTask<ExtractionArgs, JobStatus, ExtractResponse>((args, io) =>
    following(
      "extraction",
      keptArgs(args),
      io,
      (onUpdate) => api.extractJob(args.opts, onUpdate, { signal: io.signal }),
      (id, onUpdate, signal) => api.followExtractJob(id, onUpdate, { signal }),
    ),
  );
  const evaluation = createTask<EvalRequest, JobStatus, EvalResult>((body, io) =>
    following(
      "evaluation",
      body,
      io,
      (onUpdate) => api.evaluateJob(body, onUpdate, { signal: io.signal }),
      (id, onUpdate, signal) => api.followEvalJob(id, onUpdate, { signal }),
    ),
  );
  // A finished evaluation is a new run: any list of runs on screen loads again to show it.
  evaluation.onDone(() => invalidate(queries.runs().key));
  return {
    extraction,
    evaluation,
    resumeFollowed: () => {
      const toResume = followedJobs();
      if (toResume.extraction) extraction.resume(toResume.extraction.args as ExtractionArgs, toResume.extraction.id);
      if (toResume.evaluation) evaluation.resume(toResume.evaluation.args as EvalRequest, toResume.evaluation.id);
    },
    dispose: () => {
      extraction.abandon();
      evaluation.abandon();
    },
  };
}

export const JobsContext = createContext<Jobs | null>(null);

/** The app's jobs (App provides them). */
export function useJobs(): Jobs {
  const jobs = useContext(JobsContext);
  if (!jobs) throw new Error("useJobs needs a JobsContext provider (App sets one)");
  return jobs;
}
