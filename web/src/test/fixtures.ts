/** Typed builders: each copies the server's recorded answer (contract/) where there is one and lays
 *  `overrides` over it, so a test names only what it is about yet gets every required field. */
import type { EvalRequest } from "@/api/client";
import type {
  Dataset,
  DatasetCase,
  DatasetDetail,
  DatasetEdit,
  DatasetInfo,
  EnvEdit,
  EnvState,
  EnvVar,
  EvalCase,
  EvalResult,
  ExtractResponse,
  Field,
  FieldResult,
  JobStatus,
  Meta,
  Metrics,
  NewCase,
  NewCaseResult,
  PoolCase,
  ProfileInfo,
  Report,
  ReviewQuality,
  RunCase,
  RunConfig,
  RunMetrics,
  RunSummary,
} from "@/api/types";
import caseAdded from "@/contract/case-added.json";
import dataset from "@/contract/dataset.json";
import datasetCase from "@/contract/dataset-case.json";
import datasetCases from "@/contract/dataset-cases.json";
import datasets from "@/contract/datasets.json";
import env from "@/contract/env.json";
import evalRun from "@/contract/eval-run.json";
import evalRunCase from "@/contract/eval-run-case.json";
import evalRuns from "@/contract/eval-runs.json";
import extract from "@/contract/extract.json";
import job from "@/contract/job.json";
import jobAccepted from "@/contract/job-accepted.json";
import jobCancelled from "@/contract/job-cancelled.json";
import meta from "@/contract/meta.json";

/** JSON widens unions to string and tuples to arrays; contract.test.ts checks them, so these are the only casts. */
const recorded = {
  meta: meta as unknown as Meta,
  extract: extract as unknown as ExtractResponse,
  evalRun: evalRun as unknown as EvalResult,
  evalRuns: evalRuns as unknown as RunSummary[],
  evalRunCase: evalRunCase as unknown as RunCase,
  dataset: dataset as unknown as Dataset,
  datasets: datasets as unknown as DatasetInfo[],
  datasetCase: datasetCase as unknown as DatasetDetail,
  datasetCases: datasetCases as unknown as PoolCase[],
  caseAdded: caseAdded,
  env: env as unknown as EnvState,
  jobAccepted: jobAccepted as unknown as JobStatus,
  job: job as unknown as JobStatus,
  jobCancelled: jobCancelled as unknown as JobStatus,
};

/** Deep copy, so no test changes what another builds from. */
const fresh = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const first = <T>(list: T[], what: string): T => {
  const item = list[0];
  if (item === undefined) throw new Error(`the recording has no ${what}`);
  return fresh(item);
};

export const makeMeta = (overrides: Partial<Meta> = {}): Meta => ({ ...fresh(recorded.meta), ...overrides });

export const makeProfile = (overrides: Partial<ProfileInfo> = {}): ProfileInfo => ({
  ...(fresh(recorded.meta.profiles.find((p) => p.file === "offline.yaml")) ?? first(recorded.meta.profiles, "profile")),
  ...overrides,
});

export const makeExtract = (overrides: Partial<ExtractResponse> = {}): ExtractResponse => ({
  ...fresh(recorded.extract),
  ...overrides,
});

export const makeReport = (overrides: Partial<Report> = {}): Report => ({
  ...fresh(recorded.extract.report),
  ...overrides,
});

/** Each part given is laid over the recorded one, key by key. */
export function makeRunMetrics(overrides: { [K in keyof RunMetrics]?: Partial<RunMetrics[K]> } = {}): RunMetrics {
  const base = fresh(recorded.extract.report.metrics);
  return {
    latency: { ...base.latency, ...overrides.latency },
    pages: { ...base.pages, ...overrides.pages },
    cost: { ...base.cost, ...overrides.cost },
    review: { ...base.review, ...overrides.review },
  };
}

export const makeField = (overrides: Partial<Field> = {}): Field => ({
  ...first(recorded.extract.report.fields, "field"),
  ...overrides,
});

export const makeEvalResult = (overrides: Partial<EvalResult> = {}): EvalResult => ({
  ...fresh(recorded.evalRun),
  ...overrides,
});

/** Metrics and review quality merge key by key; `ops` or `review_quality` undefined omits them (older run). */
export type EvalCaseOverrides = Partial<Omit<EvalCase, "metrics" | "review_quality">> & {
  metrics?: Partial<Metrics>;
  review_quality?: Partial<ReviewQuality>;
};

export function makeEvalCase(overrides: EvalCaseOverrides = {}): EvalCase {
  const { metrics, review_quality, ...rest } = overrides;
  const base = first(recorded.evalRun.cases, "case");
  const quality =
    "review_quality" in overrides && review_quality === undefined
      ? undefined
      : base.review_quality && { ...base.review_quality, ...review_quality };
  return { ...base, ...rest, metrics: { ...base.metrics, ...metrics }, review_quality: quality };
}

export const makeMetrics = (overrides: Partial<Metrics> = {}): Metrics => ({
  ...first(recorded.evalRun.cases, "case").metrics,
  ...overrides,
});

export const makeFieldResult = (overrides: Partial<FieldResult> = {}): FieldResult => ({
  ...first(first(recorded.evalRun.cases, "case").fields, "field result"),
  ...overrides,
});

export const makeRunConfig = (overrides: Partial<RunConfig> = {}): RunConfig => ({
  ...fresh(recorded.evalRun.config ?? {}),
  ...overrides,
});

export const makeRunSummary = (overrides: Partial<RunSummary> = {}): RunSummary => ({
  ...first(recorded.evalRuns, "run"),
  ...overrides,
});

export const makeRunCase = (overrides: Partial<RunCase> = {}): RunCase => ({
  ...fresh(recorded.evalRunCase),
  ...overrides,
});

export const makeDataset = (overrides: Partial<Dataset> = {}): Dataset => ({
  ...fresh(recorded.dataset),
  ...overrides,
});

export const makeDatasetCase = (overrides: Partial<DatasetCase> = {}): DatasetCase => ({
  ...first(recorded.dataset.cases, "dataset case"),
  ...overrides,
});

export const makeDatasetInfo = (overrides: Partial<DatasetInfo> = {}): DatasetInfo => ({
  ...first(recorded.datasets, "dataset"),
  ...overrides,
});

export const makeDatasetDetail = (overrides: Partial<DatasetDetail> = {}): DatasetDetail => ({
  ...fresh(recorded.datasetCase),
  ...overrides,
});

export const makePoolCase = (overrides: Partial<PoolCase> = {}): PoolCase => ({
  ...first(recorded.datasetCases, "labelled case"),
  ...overrides,
});

export const makeNewCaseResult = (overrides: Partial<NewCaseResult> = {}): NewCaseResult => ({
  ...fresh(recorded.caseAdded),
  ...overrides,
});

export const makeEnvState = (overrides: Partial<EnvState> = {}): EnvState => ({ ...fresh(recorded.env), ...overrides });

export const makeEnvVar = (overrides: Partial<EnvVar> = {}): EnvVar => ({
  ...first(recorded.env.vars, "setting"),
  ...overrides,
});

/** Recorded as a done extraction; `makeJob({ status: "running" })` and so on for other states. */
export const makeJob = <R = unknown>(overrides: Partial<JobStatus<R>> = {}): JobStatus<R> => ({
  ...(fresh(recorded.job) as JobStatus<R>),
  ...overrides,
});

export const makeJobAccepted = (overrides: Partial<JobStatus> = {}): JobStatus => ({
  ...fresh(recorded.jobAccepted),
  ...overrides,
});

/** Recorded as an evaluation cancelled before it ran. */
export const makeJobCancelled = (overrides: Partial<JobStatus> = {}): JobStatus => ({
  ...fresh(recorded.jobCancelled),
  ...overrides,
});

/** Every request with every key set, so contract/requests.test.ts checks them all; `Required<>` makes
 *  a new key a compile error here until it is added. */
export const REQUEST_SAMPLES = {
  EvalRequest: {
    dataset_file: "smoke.yaml",
    cases: ["small-digital-form"],
    profile: "offline.yaml",
    overrides: { "ocr.dpi": 300 },
    label: "contract",
  } satisfies Required<EvalRequest>,
  NewCase: {
    document: { donor_details: { surname: "Doe" } },
    dataset_file: "suite.yaml",
    case_id: "contract-case",
    description: "A case",
    run_id: "run-1",
  } satisfies Required<NewCase>,
  DatasetEdit: {
    file: "contract.yaml",
    name: "Contract",
    description: "",
    critical_fields: ["*.surname"],
    cases: ["small-digital-form"],
  } satisfies Required<DatasetEdit>,
  EnvEdit: { value: "sk-1", persist: false } satisfies Required<EnvEdit>,
};
