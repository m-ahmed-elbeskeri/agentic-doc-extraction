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
  scaled: boolean; // worked out from the run's time per document run, not as recorded
}

/** An earlier run's time and cost for `cases` cases each run `repeats` times: as recorded if it ran
 *  exactly that, else scaled per document run (a case run 3 times costs about 3 runs of it). */
export function scaledTo(run: RunSummary, cases: number, repeats = 1): Estimate {
  // A run that lists no cases is taken to have run this many; older runs record no repeats (once).
  const ranCases = run.cases.length || cases;
  const ranRepeats = run.repeats ?? run.config?.repeats ?? 1;
  if (ranCases === cases && ranRepeats === repeats) return { elapsed_s: run.elapsed_s, usd: run.usd, scaled: false };
  const k = (cases * repeats) / (ranCases * ranRepeats);
  return { elapsed_s: run.elapsed_s * k, usd: run.usd === null ? null : run.usd * k, scaled: true };
}

/** What an estimate is for: "12 cases", or "3 runs of each of 12 cases". */
export function estimateScope(cases: number, repeats: number): string {
  if (repeats === 1) return plural(cases, "case");
  return cases === 1 ? `${repeats} runs of the 1 case` : `${repeats} runs of each of ${plural(cases, "case")}`;
}
