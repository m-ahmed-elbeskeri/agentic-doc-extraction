import { invalidate, writeQuery } from "@/api/cache";
import type { EvalRequest, ExtractOptions } from "@/api/client";
import { api, ApiError } from "@/api/client";
import type { JobErrorCode } from "@/api/pollJob";
import { jobAgeMs, jobGoneText, lostJob } from "@/api/pollJob";
import { queries } from "@/api/queries";
import type { EvalResult, ExtractResponse, JobStatus, Strategy } from "@/api/types";
import { isRecord } from "@/lib/storage";
import { STORAGE_KEYS } from "@/lib/storageKeys";

import { sessionValue, storeContext } from "./sessionStore";
import type { Task, TaskIO } from "./task";
import { createTask } from "./task";

export interface ExtractionArgs {
  opts: ExtractOptions;
  /** null for a job reopened by its id from the URL: its updates name its own profile. */
  strategy: Strategy | null;
  /** The job the Playground's URL named when this one started. When it ends, its result goes in the
   *  URL only if the URL still names that job: a link opened meanwhile is the user's choice. */
  from?: string | null;
}

type Kind = "extraction" | "evaluation";

/** For resuming after a reload. The upload is not kept: the queued job already has it. */
const FOLLOWED = STORAGE_KEYS.jobs;
const FOLLOWED_VERSION = 1;
interface FollowedJobs {
  extraction?: { id: string; args: ExtractionArgs };
  evaluation?: { id: string; args: EvalRequest };
}
// The kept args are only displayed (a resumed job runs with its own settings), so these checks look
// only at the fields the app reads.
const maybe = (v: unknown, type: "string" | "object") => v === undefined || v === null || typeof v === type;
const isExtractionArgs = (v: unknown): v is ExtractionArgs =>
  isRecord(v) &&
  isRecord(v.opts) &&
  maybe(v.opts.profile, "string") &&
  maybe(v.strategy, "string") &&
  maybe(v.from, "string");
const isEvalRequest = (v: unknown): v is EvalRequest =>
  isRecord(v) && maybe(v.dataset_file, "string") && maybe(v.profile, "string") && maybe(v.label, "string");
const isFollowed = (v: unknown, isArgs: (args: unknown) => boolean) =>
  v === undefined || (isRecord(v) && typeof v.id === "string" && isArgs(v.args));
const isFollowedJobs = (v: unknown): v is FollowedJobs =>
  isRecord(v) && isFollowed(v.extraction, isExtractionArgs) && isFollowed(v.evaluation, isEvalRequest);

interface Followed {
  all: () => FollowedJobs;
  remember: (kind: Kind, entry: { id: string; args: unknown } | undefined) => void;
}

/** The jobs kept for a reload, held in memory: sessionStorage is read once, not on every job update. */
function followedJobs(): Followed {
  const kept = sessionValue(FOLLOWED, FOLLOWED_VERSION, isFollowedJobs);
  const all = () => kept.read() ?? {};
  return {
    all,
    remember: (kind, entry) => kept.write({ ...all(), [kind]: entry }),
  };
}

export interface Jobs {
  extraction: Task<ExtractionArgs, JobStatus, ExtractResponse>;
  evaluation: Task<EvalRequest, JobStatus, EvalResult>;
  resumeFollowed: () => void;
  /** Stops following both jobs, for the app's teardown. The jobs themselves keep running on the server. */
  dispose: () => void;
}

/** Follows a job, keeping its id in sessionStorage until it ends. A job lost track of, or a follow
 *  stopped by the page going away, stays stored, so a reload resumes it. */
function following<R>(
  followed: Followed,
  kind: Kind,
  args: unknown,
  io: TaskIO<JobStatus>,
  start: (onUpdate: (job: JobStatus) => void) => Promise<R>,
  resume: (id: string, onUpdate: (job: JobStatus) => void, signal: AbortSignal) => Promise<R>,
): Promise<R> {
  let timed = !io.resume; // a job started here started when the task did
  let id = io.resume; // the job, once known
  const onUpdate = (job: JobStatus) => {
    id = job.id;
    io.uploading(false);
    io.identify(job.id);
    if (!timed) {
      // A resumed job started before this page did: its timer counts from the job's age on the server.
      timed = true;
      io.startedAt(Date.now() - jobAgeMs(job));
    }
    if (followed.all()[kind]?.id !== job.id) followed.remember(kind, { id: job.id, args });
    io.cancelWith(() => api.cancelJob(job.id));
    io.progress(job);
  };
  if (io.resume) {
    const id = io.resume;
    io.identify(id);
    io.cancelWith(() => api.cancelJob(id));
  }
  // An extraction's file goes up with its submit: until the server answers, Cancel may stop it.
  if (!io.resume && kind === "extraction") io.uploading(true);
  const work = io.resume ? resume(io.resume, onUpdate, io.signal) : start(onUpdate);
  return work.then(
    (result) => {
      followed.remember(kind, undefined);
      return result;
    },
    (e: unknown) => {
      const ended = !io.signal.aborted && lostJob(e) === null;
      if (ended) followed.remember(kind, undefined);
      // A job the server no longer has (it restarted), whether resumed or started in this tab.
      if (id && e instanceof ApiError && e.status === 404)
        throw new ApiError(404, e.detail, "job_gone" satisfies JobErrorCode, jobGoneText(id));
      throw e;
    },
  );
}

const keptArgs = ({ opts, strategy, from }: ExtractionArgs): ExtractionArgs => ({
  opts: { ...opts, file: undefined },
  strategy,
  from,
});

export function createJobs(): Jobs {
  const followed = followedJobs();
  const extraction = createTask<ExtractionArgs, JobStatus, ExtractResponse>((args, io) => {
    let last: JobStatus | null = null;
    const progress = (job: JobStatus) => {
      last = job;
      io.progress(job);
    };
    return following(
      followed,
      "extraction",
      keptArgs(args),
      { ...io, progress },
      (onUpdate) => api.extractJob(args.opts, onUpdate, { signal: io.signal }),
      (id, onUpdate, signal) => api.followExtractJob(id, onUpdate, { signal }),
    ).finally(() => {
      // The Playground may hold this job's status from a link, read while it ran ("running"): its
      // final status replaces it. A follow that ended without one (lost, gone) leaves it to be read again.
      if (!last) return;
      const key = queries.extractionJob(last.id);
      if (last.status === "done" || last.status === "failed" || last.status === "cancelled")
        writeQuery(key, last as JobStatus<ExtractResponse>);
      else invalidate(key.key);
    });
  });
  const evaluation = createTask<EvalRequest, JobStatus, EvalResult>((body, io) =>
    following(
      followed,
      "evaluation",
      body,
      io,
      (onUpdate) => api.evaluateJob(body, onUpdate, { signal: io.signal }),
      (id, onUpdate, signal) => api.followEvalJob(id, onUpdate, { signal }),
    ),
  );
  evaluation.onDone(() => invalidate(queries.runs().key));
  return {
    extraction,
    evaluation,
    resumeFollowed: () => {
      const toResume = followed.all();
      if (toResume.extraction) extraction.resume(toResume.extraction.args, toResume.extraction.id);
      if (toResume.evaluation) evaluation.resume(toResume.evaluation.args, toResume.evaluation.id);
    },
    dispose: () => {
      extraction.abandon();
      evaluation.abandon();
    },
  };
}

export const [JobsContext, useJobs] = storeContext<Jobs>("Jobs");
