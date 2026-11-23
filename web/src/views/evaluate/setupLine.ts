import { plural, secs, usd } from "@/lib/format";

import type { Estimate } from "./estimate";
import { estimateScope } from "./estimate";

/** What the Evaluate page knows when it words the line under its Run button. */
export interface SetupFacts {
  dataset: { name: string; cases: number } | null; // null until loaded (or if it failed)
  datasetFailed: boolean;
  datasetChosen: boolean; // false while there is no dataset to run at all
  pipeline: string; // the pipeline's name
  repeats: number | null; // null while the box holds no valid count
  estimate: Estimate | null; // from the last run like this one, if any
  runs: "loading" | "loaded" | "failed"; // the list the estimate is looked up in
}

/** "smoke: 12 cases · Offline · about 40.0s and $0.0000 for 12 cases, by the last run of this pipeline". */
export function setupLine(f: SetupFacts): string {
  const dataset = f.dataset
    ? `${f.dataset.name}: ${plural(f.dataset.cases, "case")}`
    : f.datasetFailed
      ? "dataset not loaded"
      : "loading the dataset";
  return `${dataset} · ${f.pipeline}${estimatePart(f)}`;
}

/** The time and cost part, starting " · ", or nothing (no valid count, the runs still loading, no dataset). */
function estimatePart({ estimate: e, repeats, runs, datasetChosen, dataset }: SetupFacts): string {
  if (repeats === null) return "";
  if (e && dataset) {
    const scope = estimateScope(dataset.cases, repeats);
    return e.scaled
      ? ` · about ${secs(e.elapsed_s)} and ${usd(e.usd)} for ${scope}, by the last run of this pipeline`
      : ` · last run of this pipeline${repeats > 1 ? `, also ${scope},` : ""} took ${secs(e.elapsed_s)} and cost ${usd(e.usd)}`;
  }
  if (!datasetChosen) return "";
  if (runs === "failed") return " · the earlier runs could not be loaded, so there is no time and cost estimate";
  if (runs === "loaded") return " · no earlier run of this pipeline to estimate time and cost from";
  return "";
}
