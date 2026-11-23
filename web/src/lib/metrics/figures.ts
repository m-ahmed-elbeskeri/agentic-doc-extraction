/** A run's figures from either API shape (EvalCase or RunSummary), mapped onto one per-case record. `aggregate`
 *  has one rule for unrecorded figures: if any case lacks one, the total is null, not zero. */
import type { EvalCase, RunSummary } from "@/api/types";
import { per1000, perDoc } from "@/lib/format";

import { orNull } from "./metric";

type SummaryCase = RunSummary["cases"][number];

/** Null where unrecorded: older runs lack review and cost figures, and summaries carry only some. */
export interface CaseRecord {
  f1: number;
  critical: number; // the shown (worst) repeat's
  criticalMean: number | null; // over the repeats; null when a summary gives only the shown one
  criticalLow: number; // the lowest of any repeat: the gate checks every repeat
  repeats: number; // times the document was run (1 for runs before repeats)
  allCriticalRight: number | null; // repeats with every critical field right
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
  silentCritical: number | null; // of those, the ones in critical fields
  elapsed: number | null; // one run of the document: the mean over its repeats
  usd: number | null;
  elapsedTotal: number | null; // every run of the document, added up
  usdTotal: number | null;
  estimated: boolean; // cost estimated from tokens, not billed
  ops: boolean; // review and cost figures were recorded
}

/** A yes/no as a count of one document, so totals count documents. */
const count = (yes: boolean | null | undefined): number | null =>
  yes === undefined || yes === null ? null : Number(yes);

/** The case's repeat summary, only when it ran more than once: with one run the case's own figures say it all. */
const repeatSummary = (c: EvalCase) => ((c.repeats ?? 1) > 1 ? c.summary : undefined);

/** A figure over every repeat of a case, added up; null when a repeat lacks it. One run: `once`. */
const overRepeats = (
  c: EvalCase,
  of: (r: NonNullable<EvalCase["per_repeat"]>[number]) => number | null | undefined,
  once: number | null,
) => {
  const runs = repeatSummary(c) ? (c.per_repeat ?? []) : [];
  if (!runs.length) return once;
  const xs = runs.map(of);
  return xs.every((x) => x !== undefined && x !== null) ? xs.reduce<number>((n, x) => n + (x ?? 0), 0) : null;
};

export const fromEvalCase = (c: EvalCase): CaseRecord => ({
  f1: c.metrics.f1,
  critical: c.metrics.critical_accuracy,
  criticalMean: repeatSummary(c)?.critical_accuracy?.mean ?? c.metrics.critical_accuracy,
  criticalLow: repeatSummary(c)?.critical_accuracy?.min ?? c.metrics.critical_accuracy,
  repeats: c.repeats ?? 1,
  // Run once (as every run before repeats was): all right or not, from its one figure.
  allCriticalRight: repeatSummary(c)?.all_critical_right ?? Number(c.metrics.critical_accuracy === 1),
  precision: c.metrics.precision,
  recall: c.metrics.recall,
  similarity: c.metrics.mean_char_similarity,
  correct: c.metrics.correct,
  expected: c.metrics.expected_fields,
  review: c.ops?.review.not_flagged_rate ?? null,
  needsPerson: count(c.ops?.review.needs_person),
  flagged: c.review_quality?.errors_flagged ?? null,
  errors: c.review_quality?.errors ?? null,
  silent: c.review_quality?.silent_errors ?? null,
  silentCritical: c.review_quality?.silent_critical_errors ?? null,
  // One run of the document (the mean, as the runs list gives it), then every run together.
  elapsed: repeatSummary(c)?.elapsed_s?.mean ?? c.elapsed_s,
  usd: c.ops ? (repeatSummary(c)?.usd?.mean ?? c.ops.cost.usd) : null,
  elapsedTotal: overRepeats(c, (r) => r.elapsed_s, c.elapsed_s),
  usdTotal: c.ops ? overRepeats(c, (r) => r.cost?.usd, c.ops.cost.usd) : null,
  estimated: Boolean(c.ops?.cost.estimated),
  ops: Boolean(c.ops),
});

export const fromSummaryCase = (c: SummaryCase): CaseRecord => ({
  f1: c.f1,
  critical: c.critical_accuracy,
  // A summary gives only the shown repeat's figure: with one run that is also the mean and the lowest.
  criticalMean: (c.repeats ?? 1) > 1 ? null : c.critical_accuracy,
  criticalLow: c.critical_accuracy,
  repeats: c.repeats ?? 1,
  allCriticalRight: c.all_critical_right ?? null,
  precision: null,
  recall: null,
  similarity: null,
  correct: null,
  expected: null,
  review: c.not_flagged ?? null,
  needsPerson: count(c.needs_person),
  flagged: c.errors_flagged ?? null,
  errors: c.errors ?? null,
  silent: c.silent_errors ?? null,
  silentCritical: null, // run summaries do not list it
  elapsed: c.elapsed_s ?? null,
  usd: c.usd ?? null,
  // Older summaries lack the totals: with one run they are the case's own figures, else unknown.
  elapsedTotal: c.elapsed_total_s ?? ((c.repeats ?? 1) > 1 ? null : (c.elapsed_s ?? null)),
  usdTotal: c.usd_total !== undefined ? c.usd_total : (c.repeats ?? 1) > 1 ? null : (c.usd ?? null),
  estimated: false, // a summary marks estimates per run (usd_estimated)
  ops: c.silent_errors !== null && c.silent_errors !== undefined,
});

/** Means of rates; sums of counts, time and cost; the worst per-case F1 and critical accuracy, which gates judge. */
export interface Totals {
  f1: number | null;
  worstF1: number | null;
  worstCritical: number | null;
  precision: number | null;
  recall: number | null;
  critical: number | null;
  criticalMean: number | null; // mean over cases of each case's mean over its repeats
  criticalLow: number | null; // the lowest of any repeat of any case
  repeats: number; // the most times any case was run
  /** Runs (repeats, added up over the cases) with every critical field right; null if a case lacks it. */
  allCriticalRight: { right: number; of: number } | null;
  similarity: number | null;
  correct: number | null;
  expected: number | null;
  review: number | null;
  needsPerson: number | null; // documents that still need a person
  flagged: number | null;
  errors: number | null;
  silent: number | null;
  silentCritical: number | null;
  elapsed: number | null; // one run over the cases (each case's mean over its repeats)
  usd: number | null;
  elapsedTotal: number | null; // every run of every case
  usdTotal: number | null;
  estimated: boolean;
  ops: boolean; // review and cost figures were recorded for every case
  docs: number; // documents the figures cover, for the cost per document
}

type Figure = Exclude<keyof CaseRecord, "estimated" | "ops">;

const minOf = (xs: number[]) => (xs.length ? Math.min(...xs) : null);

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
    worstF1: minOf(cases.map((c) => c.f1)),
    worstCritical: minOf(cases.map((c) => c.critical)),
    precision: mean("precision"),
    recall: mean("recall"),
    critical: mean("critical"),
    criticalMean: mean("criticalMean"),
    criticalLow: minOf(cases.map((c) => c.criticalLow)),
    repeats: Math.max(1, ...cases.map((c) => c.repeats)),
    allCriticalRight: orNull(sum("allCriticalRight"), (right) => ({ right, of: sum("repeats") ?? 0 })),
    similarity: mean("similarity"),
    correct: sum("correct"),
    expected: sum("expected"),
    review: mean("review"),
    needsPerson: sum("needsPerson"),
    flagged: sum("flagged"),
    errors: sum("errors"),
    silent: sum("silent"),
    silentCritical: sum("silentCritical"),
    elapsed: sum("elapsed"),
    usd: sum("usd"),
    elapsedTotal: sum("elapsedTotal"),
    usdTotal: sum("usdTotal"),
    estimated: cases.some((c) => c.estimated),
    ops: cases.every((c) => c.ops),
    docs: cases.length,
  };
}

/** One case's figures as Totals, so one column table draws both. */
export const caseFigures = (c: EvalCase): Totals => aggregate([fromEvalCase(c)]);

export const totals = (cases: EvalCase[]): Totals => aggregate(cases.map(fromEvalCase));

/** The first case with the worst F1 and the first with the worst critical accuracy; null with no cases. */
export function worstCases(cases: EvalCase[], t: Totals = totals(cases)): { f1: EvalCase; critical: EvalCase } | null {
  const [first] = cases;
  if (!first) return null;
  return {
    f1: cases.find((c) => c.metrics.f1 === t.worstF1) ?? first,
    critical: cases.find((c) => c.metrics.critical_accuracy === t.worstCritical) ?? first,
  };
}

// Summaries never change once loaded; memoized as the runs table reads several per row and per sort comparison.
const byRun = new WeakMap<RunSummary, Totals>();

export function runFigures(r: RunSummary): Totals {
  let t = byRun.get(r);
  if (!t) {
    t = aggregate(r.cases.map(fromSummaryCase));
    byRun.set(r, t);
  }
  return t;
}

export const worstF1 = (r: RunSummary) => runFigures(r).worstF1;

export const meanF1 = (r: RunSummary) => runFigures(r).f1;

/** Mean share of unflagged fields. */
export const meanReview = (r: RunSummary) => runFigures(r).review;

export const silentOf = (r: RunSummary) => runFigures(r).silent;

export const mistakesFlagged = (r: RunSummary): { flagged: number; errors: number } | null => {
  const t = runFigures(r);
  return t.flagged === null || t.errors === null ? null : { flagged: t.flagged, errors: t.errors };
};

/** Model cost per 1,000 documents at these figures' cost per document ("≈$15.00" when estimated). */
export const costPer1000 = (t: Totals): string => per1000(perDoc(t.usd, t.docs), Boolean(t.estimated && t.usd));

/** Wrong, missing and unexpected fields over every case: the count beside the run's Fields tab. */
export const mistakesIn = (cases: EvalCase[]): number =>
  cases.reduce((n, { metrics: m }) => n + m.wrong + m.missing + m.unexpected, 0);

/** The case with the smallest share of fields not flagged, among those that recorded it; null if none did. */
export function lowestNotFlagged(cases: EvalCase[]): EvalCase | null {
  let low: EvalCase | null = null;
  for (const c of cases) {
    const rate = c.ops?.review.not_flagged_rate;
    if (typeof rate !== "number") continue;
    if (!low || rate < (low.ops?.review.not_flagged_rate ?? 1)) low = c;
  }
  return low;
}
