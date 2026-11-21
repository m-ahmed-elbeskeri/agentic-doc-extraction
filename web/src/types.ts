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
}

export type TunableValues = Record<string, string | number | boolean | null>;

export interface ProfileInfo {
  file: string;
  name: string;
  description: string;
  strategy?: Strategy;
  provider?: string;
  model?: string;
  tracing?: boolean;
  ready?: boolean;
  values?: TunableValues;
}

export interface Meta {
  version: string;
  strategies: Strategy[];
  profiles: ProfileInfo[];
  tunables: Tunable[];
  tracing: { enabled: boolean; endpoint: string };
  samples: string[];
  vlm: { provider: string; model: string; credentials: boolean };
  template: { id: string; name: string; sections: { key: string; title: string }[]; fields: number };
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
  template: string;
  strategy: Strategy;
  summary: {
    fields_extracted: number;
    issues: Record<Severity, number>;
    needs_human_review: boolean;
    elapsed_s: number;
  };
  issues: Issue[];
  fields: Field[];
  agent_trace: TraceMessage[];
  timings_s: Record<string, number>;
  vlm_usage: Record<string, { requests: number; cached: number; input_tokens: number; output_tokens: number; model: string }>;
  metrics: RunMetrics;
  trace: TraceLink;
  unread: Unread[];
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
    straight_through_rate: number | null;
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
  flag_precision: number;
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
  dataset?: string; // suite file the run was scored on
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
  config: RunConfig;
}

export interface EvalCase {
  id: string;
  input: string;
  strategy: Strategy;
  passed: boolean;
  failures: string[];
  regressions: string[];
  metrics: Metrics;
  schema_valid: boolean;
  schema_errors: string[];
  issue_counts: Record<Severity, number>;
  elapsed_s: number;
  fields: FieldResult[];
  ops?: RunMetrics;
  review_quality?: ReviewQuality;
  trace?: TraceLink;
}

export interface EvalResult {
  name: string;
  suite: string;
  strategy: Strategy;
  config?: RunConfig;
  passed: boolean;
  cases: EvalCase[];
}

export interface RunSummary {
  name: string;
  suite?: string | null; // dataset name
  strategy: Strategy;
  config: RunConfig;
  passed: boolean;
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
  thresholds: Record<string, { min_f1: number; min_critical_accuracy: number; require_schema_valid: boolean }>;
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

export interface DatasetEdit {
  name: string;
  description: string;
  critical_fields: string[];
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

/** A run's kept extraction report for one case, with page sizes for the viewer. */
export interface RunCase {
  input: string;
  report: Report;
  pages: PageInfo[];
}

/** An extraction submitted to the job queue (POST /api/jobs). */
export interface JobStatus {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  position: number | null; // jobs ahead of this one while queued
  waited_s: number;
  elapsed_s: number | null;
  error: string | null;
  result?: ExtractResponse;
}
