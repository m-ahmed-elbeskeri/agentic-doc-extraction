/** A run's figures, from either shape the API gives a run in: the full cases of one run
 *  (EvalCase) or the summary of every run (RunSummary). Both map onto one per-case record, and
 *  one `aggregate` adds records up, so a figure has one rule for what is not recorded: if any case
 *  lacks it, the total lacks it too (null), rather than counting it as zero. */
import type { EvalCase, RunSummary } from "../../api/types";

type SummaryCase = RunSummary["cases"][number];

/** One case's figures; null where the case did not record one (older runs predate the review
 *  and cost figures; a run summary carries only some of them). */
export interface CaseRecord {
  f1: number;
  critical: number;
  precision: number | null;
  recall: number | null;
  similarity: number | null;
  correct: number | null;
  expected: number | null;
  review: number | null; // share of fields no check flagged
  needsPerson: number | null; // 1 when the document still needs a person, 0 when not
  flagged: number | null; // mistakes the review queue flagged
  errors: number | null; // mistakes
  silent: number | null; // mistakes nothing flagged
  elapsed: number | null;
  usd: number | null;
  estimated: boolean; // cost estimated from tokens, not billed
  ops: boolean; // review and cost figures were recorded
}

/** A yes or no as a count of one document, so the totals count the documents. */
const count = (yes: boolean | null | undefined): number | null =>
  yes === undefined || yes === null ? null : Number(yes);

export const fromEvalCase = (c: EvalCase): CaseRecord => ({
  f1: c.metrics.f1,
  critical: c.metrics.critical_accuracy,
  precision: c.metrics.precision,
  recall: c.metrics.recall,
  similarity: c.metrics.mean_char_similarity,
  correct: c.metrics.correct,
  expected: c.metrics.expected_fields,
  review: c.ops?.review.straight_through_rate ?? null,
  needsPerson: count(c.ops?.review.needs_person),
  flagged: c.review_quality?.errors_flagged ?? null,
  errors: c.review_quality?.errors ?? null,
  silent: c.review_quality?.silent_errors ?? null,
  elapsed: c.elapsed_s,
  usd: c.ops ? c.ops.cost.usd : null,
  estimated: Boolean(c.ops?.cost.estimated),
  ops: Boolean(c.ops),
});

export const fromSummaryCase = (c: SummaryCase): CaseRecord => ({
  f1: c.f1,
  critical: c.critical_accuracy,
  precision: null,
  recall: null,
  similarity: null,
  correct: null,
  expected: null,
  review: c.straight_through ?? null,
  needsPerson: count(c.needs_person),
  flagged: c.errors_flagged ?? null,
  errors: c.errors ?? null,
  silent: c.silent_errors ?? null,
  elapsed: c.elapsed_s ?? null,
  usd: c.usd ?? null,
  estimated: false, // a summary marks estimates per run (usd_estimated)
  ops: c.silent_errors !== null && c.silent_errors !== undefined,
});

/** Figures over several cases (or one): means of the rates, sums of the counts, time and cost,
 *  and the worst F1 and critical accuracy, which are what the gates judge (per case). */
export interface Totals {
  f1: number | null;
  worstF1: number | null;
  worstCritical: number | null;
  precision: number | null;
  recall: number | null;
  critical: number | null;
  similarity: number | null;
  correct: number | null;
  expected: number | null;
  review: number | null;
  needsPerson: number | null; // documents that still need a person
  flagged: number | null;
  errors: number | null;
  silent: number | null;
  elapsed: number | null;
  usd: number | null;
  estimated: boolean;
  ops: boolean; // review and cost figures were recorded for every case
  docs: number; // documents the figures cover, for the cost per document
}

type Figure = Exclude<keyof CaseRecord, "estimated" | "ops">;

/** Add records up. No cases: no rates and no worst case, but counts of zero. */
export function aggregate(cases: CaseRecord[]): Totals {
  const known = (k: Figure) => cases.every((c) => c[k] !== null);
  const sum = (k: Figure) => (known(k) ? cases.reduce((n, c) => n + (c[k] ?? 0), 0) : null);
  const mean = (k: Figure) => {
    const s = sum(k);
    return s === null || !cases.length ? null : s / cases.length;
  };
  return {
    f1: mean("f1"),
    worstF1: cases.length ? Math.min(...cases.map((c) => c.f1)) : null,
    worstCritical: cases.length ? Math.min(...cases.map((c) => c.critical)) : null,
    precision: mean("precision"),
    recall: mean("recall"),
    critical: mean("critical"),
    similarity: mean("similarity"),
    correct: sum("correct"),
    expected: sum("expected"),
    review: mean("review"),
    needsPerson: sum("needsPerson"),
    flagged: sum("flagged"),
    errors: sum("errors"),
    silent: sum("silent"),
    elapsed: sum("elapsed"),
    usd: sum("usd"),
    estimated: cases.some((c) => c.estimated),
    ops: cases.every((c) => c.ops),
    docs: cases.length,
  };
}

/** One case's figures, in the shape of the totals so one table of columns draws both. */
export const caseFigures = (c: EvalCase): Totals => aggregate([fromEvalCase(c)]);

/** All of a run's cases together. */
export const totals = (cases: EvalCase[]): Totals => aggregate(cases.map(fromEvalCase));

/** The cases where each gate figure is lowest, since the gates judge each case: the first case
 *  with the worst F1, and the first with the worst critical accuracy (as `totals` define the
 *  worst). Null for a run with no cases. */
export function worstCases(cases: EvalCase[], t: Totals = totals(cases)): { f1: EvalCase; critical: EvalCase } | null {
  const [first] = cases;
  if (!first) return null;
  return {
    f1: cases.find((c) => c.metrics.f1 === t.worstF1) ?? first,
    critical: cases.find((c) => c.metrics.critical_accuracy === t.worstCritical) ?? first,
  };
}

// A run's summary is never changed once loaded, so its figures are worked out once per object:
// the runs table reads several per row, and again on every comparison while sorting.
const byRun = new WeakMap<RunSummary, Totals>();

/** A listed run's figures, from its summary. */
export function runFigures(r: RunSummary): Totals {
  let t = byRun.get(r);
  if (!t) {
    t = aggregate(r.cases.map(fromSummaryCase));
    byRun.set(r, t);
  }
  return t;
}

/** The worst case's F1 (what the gates judge); null for a run with no cases. */
export const worstF1 = (r: RunSummary) => runFigures(r).worstF1;

export const meanF1 = (r: RunSummary) => runFigures(r).f1;

/** The mean share of fields not flagged, when every case recorded it. */
export const meanReview = (r: RunSummary) => runFigures(r).review;

/** Silent errors across the cases, when every case recorded them. */
export const silentOf = (r: RunSummary) => runFigures(r).silent;

/** Mistakes the review queue flagged, out of all mistakes, across a run's cases. */
export const mistakesFlagged = (r: RunSummary): { flagged: number; errors: number } | null => {
  const t = runFigures(r);
  return t.flagged === null || t.errors === null ? null : { flagged: t.flagged, errors: t.errors };
};
