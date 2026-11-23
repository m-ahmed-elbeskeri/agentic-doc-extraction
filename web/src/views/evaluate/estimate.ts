import type { RunSummary } from "@/api/types";
import { plural } from "@/lib/format";

/** Newest run (`runs` is newest first) of `profile` on `dataset`, settings unchanged, time recorded; a
 *  run naming no dataset used `defaultFile`. None while either is unknown: another dataset would mislead. */
export function lastRunLike(
  runs: RunSummary[] | null,
  profile: string,
  dataset: string | null,
  defaultFile: string | null,
): RunSummary | null {
  if (!runs || !dataset) return null;
  return (
    runs.find(
      (r) =>
        r.config?.file === profile &&
        (r.config.dataset_file ?? defaultFile) === dataset &&
        !Object.keys(r.config.overrides ?? {}).length &&
        Boolean(r.elapsed_s),
    ) ?? null
  );
}

export interface Estimate {
  elapsed_s: number;
  usd: number | null;
  scaled: boolean; // worked out from the run's time per document per run, not as recorded
}

/** An earlier run's time and cost for `cases` cases each run `repeats` times. A run's `elapsed_s` and
 *  `usd` are one pass over its cases (each case's mean over its runs), so the estimate is that pass,
 *  per case, times the cases and the runs of each. It is the run's own total instead when the run did
 *  exactly that and recorded its total (a run made once records the one pass). */
export function scaledTo(run: RunSummary, cases: number, repeats = 1): Estimate {
  // A run that lists no cases is taken to have run this many; older runs record no repeats (once).
  const ranCases = run.cases.length || cases;
  const ranRepeats = run.repeats ?? run.config?.repeats ?? 1;
  const totalKnown = run.elapsed_total_s !== undefined || ranRepeats === 1;
  if (ranCases === cases && ranRepeats === repeats && totalKnown)
    return {
      elapsed_s: run.elapsed_total_s ?? run.elapsed_s,
      usd: run.usd_total !== undefined ? run.usd_total : run.usd,
      scaled: false,
    };
  const k = (cases * repeats) / ranCases;
  return { elapsed_s: run.elapsed_s * k, usd: run.usd === null ? null : run.usd * k, scaled: true };
}

/** What an estimate is for: "12 cases", or "3 runs of each of 12 cases". */
export function estimateScope(cases: number, repeats: number): string {
  if (repeats === 1) return plural(cases, "case");
  return cases === 1 ? `${repeats} runs of the 1 case` : `${repeats} runs of each of ${plural(cases, "case")}`;
}
