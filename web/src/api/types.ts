/** Hand-typed API JSON (snake_case) mirroring server/models.py and server/routes/; change both sides
 *  together. contract/ checks them against recorded responses (tests/integration/test_api_contract.py). */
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

export interface PlanStep {
  name: string;
  role: string;
}

/** Agents in order; `review` runs only when a field needs it, `recheck` after a review. */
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

/** Relative to the project root when that is the server's cwd, else absolute. */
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
    // Runs saved before the blocking/advisory split lack both.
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
  /** Resolved settings, kept for report readers; the app shows RunConfig instead. */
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
    not_flagged_rate: number | null; // the share of fields no check flagged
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
  /** Of the silent errors, those in critical fields. Runs saved before it lack it. */
  silent_critical_errors?: number;
  error_detection_rate: number;
  flag_precision: number | null; // of the fields flagged, the share that were wrong; null: none flagged
  auto_accept_accuracy: number;
}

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
  repeats?: number; // how many times each document was run; older runs lack it (once)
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

/** `max_silent_errors` null: no limit. */
export interface CaseThresholds {
  min_f1: number;
  min_critical_accuracy: number;
  require_schema_valid: boolean;
  max_silent_errors: number | null;
  /** Least share of fields no check flagged; the gate fails below it. Null or absent: no such bar
   *  (the page-reading gate has none; runs saved before it lack it). */
  min_not_flagged?: number | null;
  /** Most silent errors allowed in critical fields; null or absent: no such bar. */
  max_silent_critical?: number | null;
}

export interface EvalCase {
  id: string;
  input: string;
  strategy: Strategy;
  passed: boolean; // held to a gate and met it: false too when it had no gate (gate: null)
  gate?: string | null; // the gate the case was held to; null: it had none for this run (no gate)
  /** null when not gated; older runs lack it, leaving only `passed` and `failures`. */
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
  /** How many times the document was run; the case's own fields are its worst repeat (by F1, then
   *  critical fields, then silent errors), `shown_repeat` (1-based). Older runs lack all four. */
  repeats?: number;
  shown_repeat?: number;
  per_repeat?: RepeatResult[];
  summary?: RepeatSummary;
}

/** One repeat of a case: its figures, and where its output and report were written. */
export interface RepeatResult {
  repeat: number; // 1-based
  passed: boolean;
  failures: string[];
  regressions: string[];
  metrics: Metrics;
  review_quality?: ReviewQuality;
  cost?: RunMetrics["cost"];
  elapsed_s: number;
  outputs: { output: string; report: string }; // paths in the run's folder
}

/** A figure over a case's repeats; null when no repeat recorded it. */
export type Spread = { mean: number; min: number; max: number } | null;

/** A case's figures over its repeats. */
export interface RepeatSummary {
  f1: Spread;
  critical_accuracy: Spread;
  silent_errors: Spread;
  silent_critical_errors: Spread;
  not_flagged: Spread;
  usd: Spread;
  elapsed_s: Spread;
  all_critical_right: number; // repeats with every critical field right
  passed: number; // repeats that passed the gate
  identical: boolean; // every repeat read the same values
}

/** GET /api/eval/runs/{name}, and an evaluation job's result. */
export interface EvalResult {
  name: string;
  dataset_name: string;
  strategy: Strategy;
  config?: RunConfig;
  passed: boolean; // every case was held to a gate and met it
  gated?: boolean; // false: a case had no gate (the verdict is NOT GATED); older runs lack it
  cases: EvalCase[];
}

export interface RunSummary {
  name: string;
  baseline: boolean; // a CI baseline (evals/baselines/), not a run made by the app or the CLI
  dataset_name?: string | null;
  strategy: Strategy;
  config: RunConfig;
  passed: boolean;
  gated?: boolean; // as EvalResult.gated
  created: string;
  // One pass over the dataset: each case's mean over its repeats, added up. Older runs: the shown repeat's.
  elapsed_s: number;
  usd: number | null;
  // Every repeat of every case; older runs lack them.
  elapsed_total_s?: number;
  usd_total?: number | null;
  usd_estimated?: boolean;
  critical_accuracy?: number | null; // the worst case's; older runs lack it
  repeats?: number; // the most times any case was run
  /** The case with the smallest share of runs with every critical field right: k of N. */
  all_critical_right?: { right: number; of: number } | null;
  cases: {
    id: string;
    f1: number;
    critical_accuracy: number;
    elapsed_s: number | null; // the mean over the case's repeats
    usd: number | null;
    elapsed_total_s?: number | null; // every repeat; older runs lack them
    usd_total?: number | null;
    silent_errors: number | null;
    trace_url: string | null;
    not_flagged?: number | null;
    needs_person?: boolean | null; // null: an older run, which did not record it
    errors?: number | null;
    errors_flagged?: number | null;
    repeats?: number;
    all_critical_right?: number | null; // repeats with every critical field right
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
  /** By gate name (a strategy, or a profile's `gate`). */
  thresholds: Record<string, Omit<CaseThresholds, "max_silent_errors"> & { max_silent_errors?: number | null }>;
}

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

export interface PoolCase {
  id: string;
  description: string;
  input: string;
  tags: string[];
  pages: number;
  fields: number;
  datasets: string[];
}

/** `value` null clears; `persist` also writes the env file. */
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

export interface DatasetDeleted {
  deleted: string;
}

/** DatasetBody in server/schemas.py; `document` becomes the case's golden label. */
export interface NewCase {
  document: Record<string, unknown>;
  dataset_file?: string | null; // the dataset file to add it to; none: the default
  case_id: string;
  description: string;
  run_id: string;
}

/** `golden` is relative to the dataset's folder; `input` is the PDF's name in the data folder. */
export interface NewCaseResult {
  case_id: string;
  golden: string;
  input: string;
  dataset_file: string;
}

/** PUT /api/dataset/{case}: the golden file written, by name. */
export interface CaseSaved {
  saved: string;
}

export interface RunCase {
  input: string;
  report: Report;
  pages: PageInfo[];
}

/** The last three are final. */
export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

/** A queued extraction or evaluation (server/jobs.py): POST /api/jobs and /api/eval answer it (202);
 *  GET /api/jobs/{id} polls it, with `result` once done. */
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
