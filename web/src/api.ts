import type { Dataset, DatasetDetail, DatasetEdit, DatasetInfo, PoolCase, EnvState, EvalResult, ExtractResponse, JobStatus, Meta, RunCase, RunSummary, Strategy, TunableValues, Validation } from "./types";

export class ApiError extends Error {}

function extractForm(opts: ExtractOptions): FormData {
  const form = new FormData();
  if (opts.file) form.append("file", opts.file);
  if (opts.sample) form.append("sample", opts.sample);
  if (opts.profile) form.append("profile", opts.profile);
  if (opts.strategy) form.append("strategy", opts.strategy);
  if (opts.overrides && Object.keys(opts.overrides).length) form.append("overrides", JSON.stringify(opts.overrides));
  return form;
}

async function parse<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let detail = `${res.status} ${res.statusText}`;
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (body.detail !== undefined) {
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    }
  } catch {
    /* not JSON */
  }
  throw new ApiError(detail);
}

const get = <T,>(url: string) => fetch(url).then((r) => parse<T>(r));
const send = <T,>(method: string, url: string, body: unknown) =>
  fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => parse<T>(r));

export interface ExtractOptions {
  file?: File;
  sample?: string;
  profile?: string;
  strategy?: Strategy;
  overrides?: TunableValues;
}

const suiteQ = (suite?: string | null) => (suite ? `?suite=${encodeURIComponent(suite)}` : "");

export const api = {
  meta: () => get<Meta>("/api/meta"),
  extract: (opts: ExtractOptions) =>
    fetch("/api/extract", { method: "POST", body: extractForm(opts) }).then((r) => parse<ExtractResponse>(r)),
  /** Submit as a job and poll until it finishes, so a long scan never rides on one request. */
  extractJob: async (opts: ExtractOptions, onUpdate?: (job: JobStatus) => void): Promise<ExtractResponse> => {
    let job = await fetch("/api/jobs", { method: "POST", body: extractForm(opts) }).then((r) => parse<JobStatus>(r));
    for (let i = 0; ; i++) {
      onUpdate?.(job);
      if (job.status === "done" && job.result) return job.result;
      if (job.status === "failed") throw new Error(job.error ?? "extraction failed");
      await new Promise((resolve) => setTimeout(resolve, i < 4 ? 300 : 1000));
      job = await get<JobStatus>(`/api/jobs/${job.id}`);
    }
  },
  validate: (document: unknown) => send<Validation>("POST", "/api/validate", { document }),
  datasets: () => get<DatasetInfo[]>("/api/datasets"),
  datasetCases: () => get<PoolCase[]>("/api/datasets/cases"),
  createDataset: (body: DatasetEdit) => send<DatasetInfo>("POST", "/api/datasets", body),
  editDataset: (file: string, body: DatasetEdit) => send<DatasetInfo>("PUT", `/api/datasets/${encodeURIComponent(file)}`, body),
  deleteDataset: (file: string) => send<{ deleted: string }>("DELETE", `/api/datasets/${encodeURIComponent(file)}`, undefined),
  dataset: (suite?: string | null) => get<Dataset>(`/api/dataset${suiteQ(suite)}`),
  datasetCase: (id: string, suite?: string | null) =>
    get<DatasetDetail>(`/api/dataset/${encodeURIComponent(id)}${suiteQ(suite)}`),
  saveCase: (id: string, document: unknown, suite?: string | null) =>
    send<{ saved: string }>("PUT", `/api/dataset/${encodeURIComponent(id)}`, { document, suite }),
  addCase: (body: { case_id: string; description: string; run_id: string; document: unknown }) =>
    send<{ case_id: string }>("POST", "/api/dataset", body),
  evaluate: (body: { suite?: string | null; cases: string[]; profile?: string; overrides?: TunableValues; label?: string }) =>
    send<EvalResult>("POST", "/api/eval", body),
  env: () => get<EnvState>("/api/env"),
  setEnv: (name: string, value: string | null, persist: boolean) =>
    send<EnvState>("PUT", `/api/env/${encodeURIComponent(name)}`, { value, persist }),
  runs: () => get<RunSummary[]>("/api/eval/runs"),
  run: (name: string) => get<EvalResult>(`/api/eval/runs/${encodeURIComponent(name)}`),
  runCase: (name: string, caseId: string) =>
    get<RunCase>(`/api/eval/runs/${encodeURIComponent(name)}/cases/${encodeURIComponent(caseId)}`),
  runPage: (runId: string, page: number) => `/api/runs/${runId}/pages/${page}`,
  documentPage: (name: string, page: number) =>
    `/api/documents/${encodeURIComponent(name)}/pages/${page}`,
};
