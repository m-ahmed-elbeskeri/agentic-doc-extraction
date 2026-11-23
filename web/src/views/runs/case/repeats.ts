/** A case run several times ("repeats"): its figures over the runs, in words for CaseRepeats, and which
 *  run the case report shows (`?repeat=k` in the URL). */
import type { EvalCase, RepeatResult, RepeatSummary, Spread } from "@/api/types";
import { pct, secs, usd } from "@/lib/format";
import { href } from "@/lib/routes";

/** Repeats are shown only when the document was run more than once; older runs lack them (one run). */
export const repeatsOf = (c: EvalCase): { n: number; summary: RepeatSummary } | null =>
  c.summary && (c.repeats ?? 1) > 1 ? { n: c.repeats ?? 1, summary: c.summary } : null;

/** A count's mean can be a fraction (0.7 silent errors per run): one decimal then, none when whole. */
export const count = (x: number): string => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** "92.0% (88.0%–95.0%)": the mean, then the lowest and highest; one figure when every run agreed. */
export const spreadText = (s: Spread, fmt: (x: number) => string): string => {
  if (!s) return "—";
  if (s.min === s.max) return `${fmt(s.mean)} in every run`;
  return `${fmt(s.mean)} (${fmt(s.min)}–${fmt(s.max)})`;
};

/** The summary's figures, labelled, in the order the section lists them. */
export const spreadLines = (s: RepeatSummary): { label: string; value: string }[] => [
  { label: "F1", value: spreadText(s.f1, (x) => pct(x)) },
  { label: "Critical fields right", value: spreadText(s.critical_accuracy, (x) => pct(x)) },
  { label: "Silent errors", value: spreadText(s.silent_errors, count) },
  { label: "Silent errors in critical fields", value: spreadText(s.silent_critical_errors, count) },
  { label: "Fields not flagged", value: spreadText(s.not_flagged, (x) => pct(x)) },
  { label: "Cost", value: spreadText(s.usd, usd) },
  { label: "Time", value: spreadText(s.elapsed_s, secs) },
];

/** One repeat's row in the table: figures it lacks (older shapes, unpriced) read "—". */
export const repeatRow = (r: RepeatResult, gated: boolean) => ({
  passed: gated ? (r.passed ? "yes" : "no") : "no gate",
  f1: pct(r.metrics.f1),
  critical: pct(r.metrics.critical_accuracy),
  silent: r.review_quality ? count(r.review_quality.silent_errors) : "—",
  silentCritical:
    r.review_quality?.silent_critical_errors === undefined ? "—" : count(r.review_quality.silent_critical_errors),
  cost: r.cost ? usd(r.cost.usd) : "—",
  time: secs(r.elapsed_s),
});

/** The run of a case that `?repeat=k` asks for (1-based, as RepeatResult.repeat numbers them), when it is
 *  another run than the shown one. Null otherwise: no param, not a whole number from 1 to the case's
 *  runs, or the shown run itself (which the report shows anyway). */
export const viewedRepeat = (params: URLSearchParams, c: EvalCase): number | null => {
  const raw = params.get("repeat");
  if (!raw || !/^\d+$/.test(raw) || !repeatsOf(c)) return null;
  const k = Number(raw);
  return k >= 1 && k <= (c.repeats ?? 1) && k !== c.shown_repeat ? k : null;
};

/** A link to this run page with run k of the case in view (null: the shown run), the rest of the URL kept. */
export const repeatHref = (run: string, params: URLSearchParams, k: number | null): string => {
  const rest = Object.fromEntries([...params].filter(([key]) => key !== "vs" && key !== "repeat"));
  return href.run(run, params.get("vs"), { ...rest, repeat: k === null ? null : String(k) });
};
