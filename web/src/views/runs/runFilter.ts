/** The Runs page's dataset filter: which datasets the runs were scored on, and the runs on one. */
import type { RunSummary } from "../../api/types";

/** The datasets (by name, as runs record them) that any run was scored on, A to Z. `chosen` is
 *  listed too when no run has it (an old link), so the filter always shows what it filters on. */
export function runDatasets(runs: RunSummary[], chosen: string | null): string[] {
  const names = new Set(runs.map((r) => r.dataset_name).filter((s): s is string => Boolean(s)));
  if (chosen) names.add(chosen);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The runs on `dataset`, in the order given (newest first); all of them for none. */
export const runsOn = (runs: RunSummary[], dataset: string | null): RunSummary[] =>
  dataset ? runs.filter((r) => r.dataset_name === dataset) : runs;
