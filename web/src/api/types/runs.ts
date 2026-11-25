/** Evaluation runs (GET /api/eval/runs, /api/eval/runs/{name}): cases, figures, repeats. */
import type {
  FieldResult,
  Metrics,
  PageInfo,
  Report,
  ReviewQuality,
  RunConfig,
  RunMetrics,
  TraceLink,
} from "./extraction";
import type { Severity, Strategy } from "./meta";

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
  // Where the run came from; null on runs saved before they were recorded.
  created_at?: string | null; // when it was made, UTC ISO
  git_sha?: string | null; // the commit the code was at, "+dirty" when it had uncommitted changes
  package_version?: string | null;
  settings_sha?: string | null; // a hash of the settings it ran with
  suite_sha?: string | null; // a hash of the dataset's suite file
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

export interface RunCase {
  input: string;
  report: Report;
  pages: PageInfo[];
}
