/** The case-by-case table's columns (ResultsTable); the run list's are runColumns. */
import type { CaseThresholds } from "@/api/types";
import { pct, per1000, perDoc, secs } from "@/lib/format";
import { allRunsLine, F1_MEANS, TIPS } from "@/lib/metrics/copy";
import type { Totals } from "@/lib/metrics/figures";
import type { Metric } from "@/lib/metrics/metric";
import { orNull } from "@/lib/metrics/metric";

type Minimums = Pick<CaseThresholds, "min_f1" | "min_critical_accuracy" | "min_not_flagged">;

/** "$12.30" for 1,000 documents at these figures' cost per document. */
export const costPer1000 = (t: Totals): string => per1000(perDoc(t.usd, t.docs), Boolean(t.estimated && t.usd));

export interface CaseMetric extends Metric<Totals> {
  change: "points" | "count" | "time" | null; // how the change against B is shown
  digits?: number;
  noise?: number; // changes this small are shown but not coloured
  strong?: boolean;
  gateMin?: (g: Minimums) => number | undefined; // the case's minimum (none: not gated on it); red below it
  gateValue?: (t: Totals) => number | null; // what the gate checks, when the cell shows another figure (default: value)
  thClass?: string;
}

export const CASE_METRICS: CaseMetric[] = [
  {
    key: "f1",
    label: "F1",
    tip: `${F1_MEANS} 100% means every value right and none missed.`,
    better: "up",
    value: (t) => t.f1,
    format: (t) => orNull(t.f1, (x) => pct(x)),
    change: "points",
    strong: true,
    gateMin: (g) => g.min_f1,
  },
  {
    key: "critical",
    label: "Critical fields correct",
    tip: `${TIPS.critical} ${TIPS.allCriticalRight} With several runs the figure is their mean, and “2/3 all right” means 2 of the 3 runs got every critical field right (on All cases, the runs of every case added up). The gate checks each run, so the figure is red when any run is below the case's minimum.`,
    better: "up",
    // The mean over repeats (with one run, the figure itself), so the change against B compares like with like.
    value: (t) => t.criticalMean,
    format: (t) => orNull(t.criticalMean, (x) => pct(x)),
    sub: (t) =>
      t.repeats > 1 && t.allCriticalRight
        ? `mean, ${t.allCriticalRight.right}/${t.allCriticalRight.of} all right`
        : null,
    change: "points",
    gateMin: (g) => g.min_critical_accuracy,
    gateValue: (t) => t.criticalLow,
  },
  {
    key: "similarity",
    label: "Char. similarity",
    tip: "Mean character similarity of each value to the ground truth (100% = identical). Shows how near the misses are: a high score with a low F1 means small slips, not wrong fields.",
    better: "up",
    value: (t) => t.similarity,
    format: (t) => orNull(t.similarity, (x) => pct(x)),
    change: "points",
  },
  {
    key: "correct",
    label: "Correct",
    tip: "Values that match the ground truth, out of all values the form should have.",
    better: "up",
    value: (t) => t.correct,
    format: (t) => (t.correct === null ? null : `${t.correct} / ${t.expected}`),
    change: "count",
  },
  {
    key: "review",
    label: "Fields not flagged",
    tip: TIPS.notFlagged,
    better: "up",
    value: (t) => t.review,
    format: (t) => orNull(t.review, (x) => pct(x, 0)),
    change: "points",
    digits: 0,
    gateMin: (g) => g.min_not_flagged ?? undefined,
  },
  {
    key: "person",
    label: "Needs a person",
    tip: TIPS.needsPerson,
    better: "down",
    value: (t) => t.needsPerson,
    format: (t) => orNull(t.needsPerson, (n) => (t.docs === 1 ? (n ? "yes" : "no") : `${n} / ${t.docs}`)),
    tone: (t) => (t.needsPerson ? "tone-warn" : undefined),
    change: "count",
  },
  {
    key: "flagged",
    label: "Mistakes flagged",
    tip: TIPS.flagged,
    better: "up",
    value: (t) => t.flagged,
    format: (t) => (t.flagged === null ? null : `${t.flagged} / ${t.errors}`),
    change: "count",
    noise: 1e9, // more flagged is only better if there were as many mistakes: never coloured
  },
  {
    key: "silent",
    label: "Silent errors",
    tip: TIPS.silent,
    better: "down",
    value: (t) => t.silent,
    // "2 (1 critical)": the critical ones are the costliest to miss, and may have a bar of their own.
    format: (t) =>
      t.silent === null ? null : t.silentCritical ? `${t.silent} (${t.silentCritical} critical)` : String(t.silent),
    tone: (t) => (t.silent === null ? undefined : t.silent ? "tone-bad" : "tone-good"),
    change: "count",
  },
  {
    key: "time",
    label: "Time",
    tip: "Wall time to extract this document; when it was run several times, one run's average, with every run together under it.",
    better: "down",
    value: (t) => t.elapsed,
    format: (t) => secs(t.elapsed),
    sub: (t) => allRunsLine(t.elapsedTotal === null ? null : secs(t.elapsedTotal), t.repeats),
    change: "time",
  },
  {
    key: "per1000",
    label: "Per 1,000 docs",
    tip: "This document's model cost (one run's average, when it was run several times), times 1,000.",
    better: "down",
    value: (t) => perDoc(t.usd, t.docs),
    format: (t) => (t.ops ? costPer1000(t) : null),
    change: null,
    thClass: "th-per1000",
  },
];
