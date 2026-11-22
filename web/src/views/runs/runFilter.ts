import type { RunSummary } from "@/api/types";

/** Datasets any run was scored on, A to Z, plus `chosen` (an old link) so the filter shows what it filters on. */
export function runDatasets(runs: RunSummary[], chosen: string | null): string[] {
  const names = new Set(runs.map((r) => r.dataset_name).filter((s): s is string => Boolean(s)));
  if (chosen) names.add(chosen);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The runs on `dataset`, in the order given (newest first); all of them for none. */
export const runsOn = (runs: RunSummary[], dataset: string | null): RunSummary[] =>
  dataset ? runs.filter((r) => r.dataset_name === dataset) : runs;
