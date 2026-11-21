/** The time and cost a new evaluation may take, from an earlier run like it. */
import type { RunSummary } from "../../api/types";

/** The latest run (`runs` come newest first) of `profile` on the dataset file `dataset`, with no
 *  setting changed and a time recorded. A run that records no dataset was scored on the default
 *  one (`defaultFile`), as its gates are. None while the runs or the dataset are unknown: an
 *  estimate from another dataset's run would mislead. */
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

/** An earlier run's time and cost for `cases` cases: as recorded when it ran that many (or
 *  records none), else scaled by its time and cost per case (it ran a subset, or the dataset has
 *  changed since). */
export function scaledTo(run: RunSummary, cases: number): Estimate {
  const ran = run.cases.length;
  if (!ran || ran === cases) return { elapsed_s: run.elapsed_s, usd: run.usd, scaled: false };
  const k = cases / ran;
  return { elapsed_s: run.elapsed_s * k, usd: run.usd === null ? null : run.usd * k, scaled: true };
}
