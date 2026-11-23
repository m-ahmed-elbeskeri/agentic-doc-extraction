import { apiFetch } from "./auth";
import { ApiError, get, send, sendRaw } from "./http";
import type { PollOptions } from "./pollJob";
import { cancelJob, EVAL_TIMEOUT_MS, EXTRACT_TIMEOUT_MS, followJob, pollJob } from "./pollJob";
import type {
  CaseSaved,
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

/** 404 code (routes/evals.py) for a run older than per-case reports; unknown cases 404 too. */
export const CASE_REPORTS_NOT_KEPT = "case_reports_not_kept";

export const predatesCaseReports = (failure: unknown): boolean =>
  failure instanceof ApiError && failure.status === 404 && failure.code === CASE_REPORTS_NOT_KEPT;

export interface ExtractOptions {
  file?: File;
  sample?: string;
  profile?: string;
  strategy?: Strategy;
  overrides?: TunableValues;
}

export interface EvalRequest {
  dataset_file?: string | null; // none: the server's default dataset
  cases?: string[]; // none: every case of the dataset
  profile?: string;
  overrides?: TunableValues;
  label?: string;
  repeats?: number; // run each document this many times (1-20); none: once
}

const datasetQ = (file?: string | null) => (file ? `?dataset_file=${encodeURIComponent(file)}` : "");
// Built apart from the path, so the path stays a plain template the contract test can read.
const repeatQ = (repeat?: number) => (repeat ? `?repeat=${repeat}` : "");

interface ReadOptions {
  signal?: AbortSignal;
}

/** Calls taking two or more strings take one named object, so none can be swapped. */
export const api = {
  meta: ({ signal }: ReadOptions = {}) => get<Meta>("/api/meta", signal),
  /** Queues the extraction and polls the job, so a long scan never rides on one request. */
  extractJob: (opts: ExtractOptions, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    pollJob<ExtractResponse>(
      (signal) => apiFetch("/api/jobs", { method: "POST", body: extractForm(opts), signal }),
      onUpdate,
      { timeoutMs: EXTRACT_TIMEOUT_MS, ...poll },
    ),
  /** 400 for an unknown case, 429 when the queue is full. */
  evaluateJob: (body: EvalRequest, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    pollJob<EvalResult>((signal) => sendRaw("POST", "/api/eval", body, signal), onUpdate, {
      timeoutMs: EVAL_TIMEOUT_MS,
      ...poll,
    }),
  /** A queued job stops at once, a running one before its next agent or case; 409 if already finished. */
  cancelJob,
  datasets: ({ signal }: ReadOptions = {}) => get<DatasetInfo[]>("/api/datasets", signal),
  datasetCases: ({ signal }: ReadOptions = {}) => get<PoolCase[]>("/api/datasets/cases", signal),
  createDataset: (body: DatasetEdit) => send<DatasetInfo>("POST", "/api/datasets", body),
  editDataset: (file: string, body: DatasetEdit) =>
    send<DatasetInfo>("PUT", `/api/datasets/${encodeURIComponent(file)}`, body),
  deleteDataset: (file: string) =>
    send<DatasetDeleted>("DELETE", `/api/datasets/${encodeURIComponent(file)}`, undefined),
  dataset: (datasetFile: string | null, { signal }: ReadOptions = {}) =>
    get<Dataset>(`/api/dataset${datasetQ(datasetFile)}`, signal),
  datasetCase: ({ datasetFile, caseId }: { datasetFile: string; caseId: string }, { signal }: ReadOptions = {}) =>
    get<DatasetDetail>(`/api/dataset/${encodeURIComponent(caseId)}${datasetQ(datasetFile)}`, signal),
  /** Saves a Playground run as a case (its document as the golden label, its PDF copied in).
   *  400 bad id, 422 schema rejects it (report in detail), 404 expired run, 409 id taken. */
  addCase: (body: NewCase) => send<NewCaseResult>("POST", "/api/dataset", body),
  /** Replaces a case's golden label: its document only, never its gates or description.
   *  422 the schema rejects it (report in detail), 404 unknown case. */
  updateCase: ({ datasetFile, caseId }: { datasetFile: string; caseId: string }, document: Record<string, unknown>) =>
    send<CaseSaved>("PUT", `/api/dataset/${encodeURIComponent(caseId)}`, {
      document,
      dataset_file: datasetFile,
    } satisfies Pick<NewCase, "document" | "dataset_file">),
  /** An extraction job as the server has it now: its status, and its result once done. 404 once the
   *  server no longer has it (it restarted). One read, not followed: followExtractJob follows. */
  extractionJob: (id: string, { signal }: ReadOptions = {}) =>
    get<JobStatus<ExtractResponse>>(`/api/jobs/${encodeURIComponent(id)}`, signal),
  /** Resume following a job a reload interrupted. */
  followExtractJob: (id: string, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    followJob<ExtractResponse>(id, onUpdate, { timeoutMs: EXTRACT_TIMEOUT_MS, ...poll }),
  followEvalJob: (id: string, onUpdate?: (job: JobStatus) => void, poll: PollOptions = {}) =>
    followJob<EvalResult>(id, onUpdate, { timeoutMs: EVAL_TIMEOUT_MS, ...poll }),
  env: ({ signal }: ReadOptions = {}) => get<EnvState>("/api/env", signal),
  setEnv: ({ name, value, persist }: { name: string; value: string | null; persist: boolean }) =>
    send<EnvState>("PUT", `/api/env/${encodeURIComponent(name)}`, { value, persist } satisfies EnvEdit),
  runs: ({ signal }: ReadOptions = {}) => get<RunSummary[]>("/api/eval/runs", signal),
  run: (name: string, { signal }: ReadOptions = {}) =>
    get<EvalResult>(`/api/eval/runs/${encodeURIComponent(name)}`, signal),
  /** A case's report; `repeat` (1-based) for one run of a document evaluated several times, else
   *  the shown run (the worst). */
  runCase: ({ run, caseId, repeat }: { run: string; caseId: string; repeat?: number }, { signal }: ReadOptions = {}) =>
    get<RunCase>(
      `/api/eval/runs/${encodeURIComponent(run)}/cases/${encodeURIComponent(caseId)}` + repeatQ(repeat),
      signal,
    ),
};

/** Page image URLs for <img src>, not fetched. */
export const urls = {
  runPage: (runId: string, page: number) => `/api/runs/${encodeURIComponent(runId)}/pages/${page}`,
  documentPage: (name: string, page: number) => `/api/documents/${encodeURIComponent(name)}/pages/${page}`,
};
