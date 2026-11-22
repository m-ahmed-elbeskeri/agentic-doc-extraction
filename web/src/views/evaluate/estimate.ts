import type { RunSummary } from "@/api/types";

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
  scaled: boolean; // worked out from the run's time per case, not as recorded
}

/** An earlier run's time and cost for `cases` cases: as recorded if it ran that many, else scaled per case. */
export function scaledTo(run: RunSummary, cases: number): Estimate {
  const ran = run.cases.length;
  if (!ran || ran === cases) return { elapsed_s: run.elapsed_s, usd: run.usd, scaled: false };
  const k = cases / ran;
  return { elapsed_s: run.elapsed_s * k, usd: run.usd === null ? null : run.usd * k, scaled: true };
}
