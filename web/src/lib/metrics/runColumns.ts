/** The run list's columns (components/RunsTable), one definition per column, and how runs sort
 *  by them. The case-by-case table's columns are caseColumns; the words, copy. */
import type { RunSummary } from "../../api/types";
import { pct, per1000, perDoc, secs, usd } from "../format";
import { caseName } from "../labels";
import { F1_MEANS, SCALE_NOTE, TIPS } from "./copy";
import { meanF1, meanReview, mistakesFlagged, silentOf, worstF1 } from "./figures";
import type { Metric } from "./metric";
import { orNull } from "./metric";

/** One scale for every mode and run, unlike the gates, which differ by mode and case:
 *  98% and above green, 95-98% plain, 90-95% amber, below 90% red. */
export type Band = "good" | "warn" | "bad" | undefined;

export const band = (x: number): Band => (x >= 0.98 ? "good" : x >= 0.95 ? undefined : x >= 0.9 ? "warn" : "bad");

export interface RunMetric extends Metric<RunSummary> {
  key: "f1" | "review" | "caught" | "silent" | "time" | "cost" | "per1000";
  sortName: string; // "By <sortName>, highest first"
  wide?: boolean; // left out of the compact table
  title?: (r: RunSummary) => string;
  band?: (r: RunSummary) => Band;
}

export type RunSortKey = "created" | RunMetric["key"];

// Runs recorded before ops metrics existed have no silent-error or cost data.
const hasOps = (r: RunSummary) => silentOf(r) !== null;

export const RUN_METRICS: RunMetric[] = [
  {
    key: "f1",
    label: "Worst-case F1",
    sortName: "worst-case F1",
    tip: `${F1_MEANS} This is the lowest of any case, which is what the gates judge; hover a cell for each case and the mean. ${SCALE_NOTE}`,
    better: "up",
    value: worstF1,
    format: (r) => orNull(worstF1(r), (x) => pct(x)), // null for a run with no cases: "—"
    title: (r) =>
      `${r.cases.map((c) => `${caseName(c.id)}: ${pct(c.f1)}`).join("\n")}\nMean: ${orNull(meanF1(r), (x) => pct(x)) ?? "—"}`,
    band: (r) => orNull(worstF1(r), band) ?? undefined,
  },
  {
    key: "review",
    label: "Fields not flagged",
    sortName: "share of fields not flagged",
    tip: `${TIPS.notFlagged} Averaged over cases; higher means less manual work.`,
    better: "up",
    wide: true,
    value: meanReview,
    format: (r) => orNull(meanReview(r), (x) => pct(x, 0)),
  },
  {
    key: "caught",
    label: "Mistakes flagged",
    sortName: "errors caught",
    tip: `${TIPS.flagged} Higher is safer.`,
    better: "up",
    wide: true,
    value: (r) => {
      const m = mistakesFlagged(r);
      return m && m.errors ? m.flagged / m.errors : null;
    },
    format: (r) => {
      const m = mistakesFlagged(r);
      return m ? `${m.flagged} / ${m.errors}` : null;
    },
  },
  {
    key: "silent",
    label: "Silent errors",
    sortName: "silent errors",
    tip: `${TIPS.silent} The number to keep at zero.`,
    better: "down",
    value: silentOf,
    format: (r) => (silentOf(r) === null ? null : String(silentOf(r))),
    tone: (r) => (silentOf(r) ? "tone-bad" : undefined),
  },
  {
    key: "time",
    label: "Total time",
    sortName: "total time",
    tip: TIPS.time,
    better: "down",
    wide: true,
    value: (r) => r.elapsed_s || null,
    format: (r) => (r.elapsed_s ? secs(r.elapsed_s) : null),
  },
  {
    key: "cost",
    label: "Cost",
    sortName: "cost",
    tip: `${TIPS.cost} ${TIPS.estimated}`,
    better: "down",
    value: (r) => r.usd,
    format: (r) => (hasOps(r) ? `${r.usd_estimated && r.usd ? "≈" : ""}${usd(r.usd)}` : null),
  },
  {
    key: "per1000",
    label: "Per 1,000 docs",
    sortName: "cost per 1,000 docs",
    tip: "Model cost per document in this run, times 1,000. The run's documents differ in size (an 8-page scan and a 1-page form), so this is their average.",
    better: "down",
    wide: true,
    value: (r) => perDoc(r.usd, r.cases.length),
    format: (r) => (hasOps(r) ? per1000(perDoc(r.usd, r.cases.length), Boolean(r.usd_estimated && r.usd)) : null),
  },
];

/** Runs ordered by a column; runs without the figure go last whichever way it is sorted. */
export function sortRuns(runs: RunSummary[], key: RunSortKey, desc: boolean): RunSummary[] {
  const metric = RUN_METRICS.find((m) => m.key === key);
  const value = (r: RunSummary): number | string | null =>
    key === "created" ? r.created : metric ? metric.value(r) : null;
  return [...runs].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1);
  });
}
