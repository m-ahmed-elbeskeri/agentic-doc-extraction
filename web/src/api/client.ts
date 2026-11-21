import { apiFetch } from "./auth";
import { ApiError, get, send, sendRaw } from "./http";
import type { PollOptions } from "./pollJob";
import { cancelJob, followJob, pollJob } from "./pollJob";
import type {
  Dataset,
  DatasetDeleted,
  DatasetDetail,
  DatasetEdit,
  DatasetInfo,
  EnvEdit,
  EnvState,
  EvalResult,
  ExtractResponse,
  JobStatus,
  Meta,
  NewCase,
  NewCaseResult,
  PoolCase,
  RunCase,
  RunSummary,
  Strategy,
  TunableValues,
} from "./types";

export { ApiError } from "./http";

function extractForm(opts: ExtractOptions): FormData {
  const form = new FormData();
  if (opts.file) form.append("file", opts.file);
  if (opts.sample) form.append("sample", opts.sample);
  if (opts.profile) form.append("profile", opts.profile);
  if (opts.strategy) form.append("strategy", opts.strategy);
  if (opts.overrides && Object.keys(opts.overrides).length) form.append("overrides", JSON.stringify(opts.overrides));
  return form;
}

/** The code of the server's 404 for a run made before runs kept per-case reports
 *  (routes/evals.py). Unknown cases are 404 too, so the code is what tells them apart. */
export const CASE_REPORTS_NOT_KEPT = "case_reports_not_kept";

/** Whether a failed run-case request means the run predates per-case reports. */
export const predatesCaseReports = (failure: unknown): boolean =>
  failure instanceof ApiError && failure.status === 404 && failure.code === CASE_REPORTS_NOT_KEPT;

export interface ExtractOptions {
  file?: File;
  sample?: string;
  profile?: string;
  strategy?: Strategy;
  overrides?: TunableValues;
}

/** An evaluation to run (POST /api/eval). */
export interface EvalRequest {
  dataset_file?: string | null; // none: the server's default dataset
  cases?: string[]; // none: every case of the dataset
  profile?: string;
  overrides?: TunableValues;
  label?: string;
}

/** A dataset file as the query parameter the dataset routes take. */
const datasetQ = (file?: string | null) => (file ? `?dataset_file=${encodeURIComponent(file)}` : "");

export const api = {
  meta: (signal?: AbortSignal) => get<Meta>("/api/meta", signal),
  /** Queue an extraction (POST /api/jobs) and follow the job until it finishes (pollJob): a long
   *  scan never rides on one request. A cold scan takes about two minutes, so the default
   *  timeout leaves room for a queue. */
  extractJob: (opts: ExtractOptions, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    pollJob<ExtractResponse>(
      (signal) => apiFetch("/api/jobs", { method: "POST", body: extractForm(opts), signal }),
      onUpdate,
      { timeoutMs: 15 * 60_000, ...poll },
    ),
  /** Queue an evaluation (POST /api/eval: 400 for an unknown case, 429 when the queue is full)
   *  and follow it to its run. Each case can take minutes, so it waits up to two hours. */
  evaluateJob: (body: EvalRequest, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    pollJob<EvalResult>((signal) => sendRaw("POST", "/api/eval", body, signal), onUpdate, {
      timeoutMs: 2 * 3_600_000,
      ...poll,
    }),
  /** Ask a job to stop (DELETE /api/jobs/{id}): a queued one is cancelled at once, a running one
   *  stops before its next agent or case. 409 when it had already finished. */
  cancelJob,
  datasets: (signal?: AbortSignal) => get<DatasetInfo[]>("/api/datasets", signal),
  datasetCases: (signal?: AbortSignal) => get<PoolCase[]>("/api/datasets/cases", signal),
  createDataset: (body: DatasetEdit) => send<DatasetInfo>("POST", "/api/datasets", body),
  editDataset: (file: string, body: DatasetEdit) =>
    send<DatasetInfo>("PUT", `/api/datasets/${encodeURIComponent(file)}`, body),
  deleteDataset: (file: string) =>
    send<DatasetDeleted>("DELETE", `/api/datasets/${encodeURIComponent(file)}`, undefined),
  dataset: (file?: string | null, signal?: AbortSignal) => get<Dataset>(`/api/dataset${datasetQ(file)}`, signal),
  datasetCase: (id: string, file?: string | null, signal?: AbortSignal) =>
    get<DatasetDetail>(`/api/dataset/${encodeURIComponent(id)}${datasetQ(file)}`, signal),
  /** Save a Playground run as a new labelled case: its document becomes the golden label as it
   *  stands, and the run's PDF is copied into the data folder. The server refuses a bad case id
   *  (400), a document the form's schema rejects (422, with the validation report as detail), an
   *  expired run (404) and a case id already taken (409). */
  addCase: (body: NewCase) => send<NewCaseResult>("POST", "/api/dataset", body),
  /** Follow an extraction or an evaluation queued before (a reload interrupted it) to its result,
   *  as the calls above do, in the app's words. */
  followExtractJob: (id: string, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    followJob<ExtractResponse>(id, onUpdate, { timeoutMs: 15 * 60_000, ...poll }),
  followEvalJob: (id: string, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    followJob<EvalResult>(id, onUpdate, { timeoutMs: 2 * 3_600_000, ...poll }),
  env: (signal?: AbortSignal) => get<EnvState>("/api/env", signal),
  setEnv: (name: string, value: string | null, persist: boolean) =>
    send<EnvState>("PUT", `/api/env/${encodeURIComponent(name)}`, { value, persist } satisfies EnvEdit),
  runs: (signal?: AbortSignal) => get<RunSummary[]>("/api/eval/runs", signal),
  run: (name: string, signal?: AbortSignal) => get<EvalResult>(`/api/eval/runs/${encodeURIComponent(name)}`, signal),
  runCase: (name: string, caseId: string, signal?: AbortSignal) =>
    get<RunCase>(`/api/eval/runs/${encodeURIComponent(name)}/cases/${encodeURIComponent(caseId)}`, signal),
  runPage: (runId: string, page: number) => `/api/runs/${encodeURIComponent(runId)}/pages/${page}`,
  documentPage: (name: string, page: number) => `/api/documents/${encodeURIComponent(name)}/pages/${page}`,
};
