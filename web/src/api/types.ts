/** The API's JSON, typed by hand, in the server's own words (snake_case, as it sends them). They
 *  mirror the server's response models (src/agentic_extractor/server/models.py, which
 *  /api/openapi.json describes) and the routes that fill them (server/routes/, with jobs.py for
 *  JobStatus); change both sides together. contract/ checks them against the server's recorded
 *  responses (tests/integration/test_api_contract.py). */
export type Strategy = "auto" | "rules" | "vlm" | "hybrid";
export type Severity = "error" | "warning" | "info";
export type FieldStatus = "correct" | "wrong" | "missing" | "unexpected";

export interface Tunable {
  key: string;
  label: string;
  type: "text" | "select" | "number" | "bool";
  group: string;
  options?: (string | { value: string; label: string })[];
  min?: number;
  max?: number;
  step?: number;
  help?: string;
  model_only?: boolean; // only matters when a model is called: hidden for offline profiles
}

export type TunableValues = Record<string, string | number | boolean | null>;

/** One agent in a profile's plan: its name as the run's messages give it, and what it does. */
export interface PlanStep {
  name: string;
  role: string;
}

/** What a profile runs (GET /api/meta): the agents in order, the review that runs only when a
 *  field needs it, what runs again after a review, and the last step. */
export interface ProfilePlan {
  steps: PlanStep[];
  review: PlanStep[];
  recheck: PlanStep[];
  final: PlanStep[];
}

export interface ProfileInfo {
  file: string;
  name: string;
  description: string;
  strategy: Strategy;
  provider: string;
  model: string;
  tracing: boolean;
  ready: boolean; // false: it calls a model whose API key is not set
  values: TunableValues;
  plan: ProfilePlan;
}

/** Where the server finds things now (the Settings page can move them): relative to the project
 *  root when that is the server's working directory, else absolute. */
export interface Folders {
  configs_dir: string; // the config profiles; AGX_CONFIG names a file in it
  suite_dir: string; // the datasets (suite files), beside the default one
  reports_dir: string; // saved eval runs
}

export interface Meta {
  version: string;
  default_profile: string | null; // AGX_CONFIG's file in the configs folder: where pickers start
  strategies: Strategy[];
  profiles: ProfileInfo[];
  tunables: Tunable[];
  tracing: { enabled: boolean; endpoint: string };
  samples: string[];
  default_sample: string | null; // the sample the Playground starts on
  profile_order: string[]; // recommended profiles, listed first in each picker group
  vlm: { provider: string; model: string; credentials: boolean };
  template: {
    id: string;
    name: string;
    sections: { key: string; title: string }[];
    groups: Record<string, string>; // output section or record ("trustee_details[0]") -> its name
    labels: Record<string, string>; // path part -> the form's name for it ("" leaves it out)
    acronyms: string[]; // words the form writes in capitals ("uk")
    fields: number;
  };
  folders: Folders;
}

export interface Field {
  path: string;
  value: unknown;
  raw: string | null;
  confidence: number;
  source: string;
  page: number | null;
  bbox: [number, number, number, number] | null;
  kind: string;
  notes: string[];
  repairs?: number;
  missing?: boolean; // a located answer area where nothing was read
}

export interface Unread {
  path: string;
  page: number;
  bbox: [number, number, number, number];
}

export interface Issue {
  severity: Severity;
  code: string;
  message: string;
  path: string | null;
  agent: string;
}

export interface TraceMessage {
  sender: string;
  recipient: string;
  kind: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface Report {
  source: string;
  source_path?: string | null; // the PDF's path on the server; runs saved before it lack it
  template: string;
  strategy: Strategy;
  summary: {
    fields_extracted: number;
    issues: Record<Severity, number>;
    needs_human_review: boolean; // a blocking issue is left (advisory ones do not count)
    // Issues a person should see, split by whether they stop the document (runs saved before
    // the split lack both).
    blocking_issues?: number;
    advisory_issues?: number;
    elapsed_s: number;
  };
  issues: Issue[];
  fields: Field[];
  agent_trace: TraceMessage[];
  timings_s: Record<string, number>;
  vlm_usage: Record<
    string,
    { requests: number; cached: number; input_tokens: number; output_tokens: number; model: string }
  >;
  metrics: RunMetrics;
  trace: TraceLink;
  unread: Unread[];
  /** The settings the run used, resolved (profile, pipeline, OCR, vision, model): kept with the
   *  report for whoever reads it; the app shows the run's config from RunConfig instead. */
  config: Record<string, unknown>;
}

export interface TraceLink {
  id: string | null;
  url: string | null;
}

export interface RunMetrics {
  latency: {
    total_s: number;
    per_page_s: number | null;
    pages_per_minute: number | null;
    slowest_agent: { agent: string; s: number } | null;
  };
  pages: { total: number; ocr: number; text_layer: number };
  cost: {
    model_requests: number;
    cached_requests: number;
    input_tokens: number;
    output_tokens: number;
    usd: number | null;
    usd_per_page: number | null;
    priced: boolean;
    estimated?: boolean; // token counts estimated (hand-off provider), not reported by an API
  };
  review: {
    fields_extracted: number;
    fields_flagged: number;
    straight_through_rate: number | null; // the share of fields no check flagged
    needs_person?: boolean; // a blocking issue is left (advisory ones do not count)
    mean_confidence: number | null;
    repaired_fields: number;
    flagged_paths: string[];
  };
}

export interface ReviewQuality {
  errors: number;
  errors_flagged: number;
  silent_errors: number;
  silent_error_paths: string[];
  error_detection_rate: number;
  flag_precision: number | null; // of the fields flagged, the share that were wrong; null: none flagged
  auto_accept_accuracy: number;
}

/** A run's settings: its profile, pipeline and model, and the dataset it was scored on. */
export interface RunConfig {
  file?: string | null;
  name?: string;
  description?: string;
  strategy?: Strategy;
  provider?: string;
  model?: string | null;
  effort?: string | null;
  tracing?: boolean;
  overrides?: TunableValues;
  label?: string | null;
  dataset_file?: string; // the dataset file the run was scored on
  gate?: string | null; // whose thresholds the run was held to (a strategy's, or the profile's)
}

export interface Metrics {
  precision: number;
  recall: number;
  f1: number;
  critical_accuracy: number;
  mean_char_similarity: number;
  expected_fields: number;
  correct: number;
  wrong: number;
  missing: number;
  unexpected: number;
}

export interface FieldResult {
  path: string;
  expected: unknown;
  predicted: unknown;
  status: FieldStatus;
  similarity: number;
  critical: boolean;
}

export interface ValidationError {
  path: string;
  message: string;
  source: "json-schema" | "pydantic";
}

export interface Validation {
  valid: boolean;
  errors: ValidationError[];
}

export interface PageInfo {
  number: number;
  width: number;
  height: number;
  text_layer: boolean;
  sections: string[];
}

export interface ExtractResponse {
  run_id: string;
  filename: string;
  document: Record<string, unknown>;
  report: Report;
  validation: Validation;
  pages: PageInfo[];
  golden: { case_id: string; metrics: Metrics; fields: FieldResult[] } | null;
  config: RunConfig; // an extraction's (it names no dataset)
}

/** A gate's limits for a case: the minimum F1 and critical-field accuracy, whether the output
 *  must be schema-valid, and the most silent errors allowed (null: no limit). */
export interface CaseThresholds {
  min_f1: number;
  min_critical_accuracy: number;
  require_schema_valid: boolean;
  max_silent_errors: number | null;
}

export interface EvalCase {
  id: string;
  input: string;
  strategy: Strategy;
  passed: boolean; // held to a gate and met it: false too when it had no gate (gate: null)
  gate?: string | null; // the gate the case was held to; null: it had none for this run (no gate)
  /** The limits the case was judged by, as the run recorded them; null when it was not gated.
   *  Older runs lack them: their `passed` and `failures` are all there is. */
  thresholds?: CaseThresholds | null;
  failures: string[]; // why it failed its gate, in the server's words
  regressions: string[];
  metrics: Metrics;
  schema_valid: boolean;
  schema_errors: string[];
  issue_counts: Record<Severity, number>;
  elapsed_s: number;
  fields: FieldResult[];
  vlm_usage?: Report["vlm_usage"]; // model calls per agent; older runs lack it
  ops?: RunMetrics;
  review_quality?: ReviewQuality;
  trace?: TraceLink;
}

/** A saved run (GET /api/eval/runs/{name}, and an evaluation job's result). */
export interface EvalResult {
  name: string;
  dataset_name: string;
  strategy: Strategy;
  config?: RunConfig;
  passed: boolean; // every case was held to a gate and met it
  gated?: boolean; // false: a case had no gate (the verdict is NOT GATED); older runs lack it
  cases: EvalCase[];
}

/** A run in the list (GET /api/eval/runs). */
export interface RunSummary {
  name: string;
  baseline: boolean; // a CI baseline (evals/baselines/), not a run made by the app or the CLI
  dataset_name?: string | null;
  strategy: Strategy;
  config: RunConfig;
  passed: boolean;
  gated?: boolean; // as EvalResult.gated
  created: string;
  elapsed_s: number;
  usd: number | null;
  usd_estimated?: boolean;
  cases: {
    id: string;
    f1: number;
    critical_accuracy: number;
    elapsed_s: number | null;
    usd: number | null;
    silent_errors: number | null;
    trace_url: string | null;
    straight_through?: number | null;
    needs_person?: boolean | null; // null: an older run, which did not record it
    errors?: number | null;
    errors_flagged?: number | null;
  }[];
}

export interface EnvVar {
  name: string;
  group: string;
  secret: boolean;
  help: string;
  set: boolean;
  preview: string | null;
  source: "environment" | ".env" | null;
  editable: boolean; // false: only where the server starts can set it (the API token)
  // Folder and file settings only:
  kind?: "dir" | "file";
  default?: string;
  must_exist?: boolean;
  effective?: string; // the path in use, resolved against the project root
  exists?: boolean;
}

export interface EnvState {
  editable: boolean;
  dotenv: string;
  root: string;
  vars: EnvVar[];
}

export interface DatasetCase {
  id: string;
  description: string;
  tags: string[];
  input: string;
  golden: string;
  pages: number;
  fields: number;
  sections: string[];
  /** Each gate's limits for the case, by its name (a strategy, or a profile's `gate`). */
  thresholds: Record<string, Omit<CaseThresholds, "max_silent_errors"> & { max_silent_errors?: number | null }>;
}

/** One eval suite file the app can evaluate against (GET /api/datasets). */
export interface DatasetInfo {
  file: string;
  name: string;
  description: string;
  cases: number;
  pages: number;
  fields: number;
  critical_fields: number;
  default: boolean;
  modified: string;
}

/** A labelled case from any dataset, to build datasets from (GET /api/datasets/cases). */
export interface PoolCase {
  id: string;
  description: string;
  input: string;
  tags: string[];
  pages: number;
  fields: number;
  datasets: string[];
}

/** A setting to set (a value) or clear (null), for this server session or also in its env file
 *  (PUT /api/env/{name}). */
export interface EnvEdit {
  value: string | null;
  persist: boolean;
}

export interface DatasetEdit {
  file?: string; // create only: the file to write, else the server makes one from the name
  name: string;
  description: string;
  critical_fields?: string[]; // left out on create: the default dataset's
  cases: string[];
}

export interface Dataset {
  file: string;
  name: string;
  description: string;
  critical_fields: string[];
  cases: DatasetCase[];
}

export interface DatasetDetail {
  id: string;
  description: string;
  input: string;
  document: Record<string, unknown>;
  annotations: Record<string, { page?: number | string; value?: unknown; evidence?: string }>;
}

/** What DELETE /api/datasets/{file} answers: the suite file removed. */
export interface DatasetDeleted {
  deleted: string;
}

/** A Playground run to keep as a new labelled case (POST /api/dataset, DatasetBody in
 *  server/schemas.py): the run's document is saved as the case's golden label. */
export interface NewCase {
  document: Record<string, unknown>;
  dataset_file?: string | null; // the dataset file to add it to; none: the default
  case_id: string;
  description: string;
  run_id: string;
}

/** What POST /api/dataset wrote: the case, its golden file (relative to the dataset's folder),
 *  the PDF's name in the data folder, and the dataset file it was added to. */
export interface NewCaseResult {
  case_id: string;
  golden: string;
  input: string;
  dataset_file: string; // the dataset file it was added to
}

/** A run's kept extraction report for one case, with page sizes for the viewer. */
export interface RunCase {
  input: string;
  report: Report;
  pages: PageInfo[];
}

/** Where a job is on the server's queue; the last three are how it ended. */
export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

/** A job on the server's queue (server/jobs.py), an extraction or an evaluation: what POST
 *  /api/jobs and POST /api/eval answer (202, with `status_url`), GET /api/jobs/{id} polls (with
 *  `result` once done: an ExtractResponse or an EvalResult) and DELETE /api/jobs/{id} cancels. */
export interface JobStatus<R = unknown> {
  id: string;
  status: JobState;
  position: number | null; // jobs ahead of this one while queued
  created: number; // seconds since the epoch, as the server's clock has it
  waited_s: number;
  elapsed_s: number | null;
  error: string | null; // why it failed, or how it was cancelled ("cancelled while it ran")
  progress: string | null; // what the work last reported ("case 1 of 2: small-digital-form")
  stopping: boolean; // asked to stop while running: it stops before its next agent or case
  kind: "extract" | "eval";
  filename: string; // the PDF, or the dataset file of an evaluation
  profile: string | null;
  name?: string; // an evaluation's run name
  status_url?: string; // in the answer that queued it
  result?: R;
}
