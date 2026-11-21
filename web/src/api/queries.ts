/** What `useApi` loads, one builder per answer: its cache key (api/cache) and its request, made
 *  together so a key always means one request and one type of answer. A key is a `:`-separated
 *  path of encoded segments, so `invalidate(prefix)` reaches everything under one ("dataset"
 *  covers each dataset and its cases) and a name holding ":" cannot pose as another key. */
import type { Query } from "./cache";
import { forget, invalidate } from "./cache";
import { api } from "./client";

export type { Query };

/** A key from its segments, each encoded: a run named "x:case:y" is "run:x%3Acase%3Ay", never
 *  the report of case "y" in run "x". */
export const keyOf = (...segments: string[]): string => segments.map(encodeURIComponent).join(":");

const query = <T>(segments: string[], load: (signal: AbortSignal) => Promise<T>): Query<T> => ({
  key: keyOf(...segments),
  load,
});

export const queries = {
  meta: () => query(["meta"], (signal) => api.meta(signal)),
  env: () => query(["env"], (signal) => api.env(signal)),
  runs: () => query(["runs"], (signal) => api.runs(signal)),
  run: (name: string) => query(["run", name], (signal) => api.run(name, signal)),
  caseReport: (run: string, caseId: string) =>
    query(["run", run, "case", caseId], (signal) => api.runCase(run, caseId, signal)),
  datasets: () => query(["datasets"], (signal) => api.datasets(signal)),
  /** A dataset by file; none is the server's default. */
  dataset: (file?: string | null) => query(["dataset", file ?? ""], (signal) => api.dataset(file, signal)),
  datasetCase: (file: string, caseId: string) =>
    query(["dataset", file, "case", caseId], (signal) => api.datasetCase(caseId, file, signal)),
  /** Every labelled case, from every dataset: what a dataset can be made of. */
  casePool: () => query(["case-pool"], (signal) => api.datasetCases(signal)),
};

/** After a dataset is deleted: the list and the pool of cases load again; the dataset and its
 *  cases are forgotten, never asked for again (they are gone). */
export function forgetDataset(file: string): void {
  forget(keyOf("dataset", file));
  for (const prefix of [queries.datasets().key, queries.casePool().key]) invalidate(prefix);
}

/** After a dataset is created or edited, or a case added: the list, every dataset (the default's
 *  key too, since it may be the one changed) and their cases, and the pool of cases. */
export function invalidateDatasets(): void {
  for (const prefix of [queries.datasets().key, keyOf("dataset"), queries.casePool().key]) invalidate(prefix);
}
