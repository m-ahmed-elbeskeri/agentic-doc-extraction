/** An extraction's result (POST /api/jobs): the report, its fields and checks, the pages. */
import type { FieldStatus, Severity, Strategy, TunableValues } from "./meta";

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
