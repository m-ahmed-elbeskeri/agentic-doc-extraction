/** Key and request built together, so a key always means one request and answer type. Keys are
 *  `:`-joined encoded segments, so `invalidate(prefix)` reaches everything under a prefix. */
import type { Query } from "./cache";
import { forget, invalidate } from "./cache";
import { api } from "./client";

export type { Query };

/** Run "x:case:y" is "run:x%3Acase%3Ay", never case "y" of run "x". */
export const keyOf = (...segments: string[]): string => segments.map(encodeURIComponent).join(":");

const query = <T>(segments: string[], load: (signal: AbortSignal) => Promise<T>): Query<T> => ({
  key: keyOf(...segments),
  load,
});

export const queries = {
  meta: () => query(["meta"], (signal) => api.meta({ signal })),
  env: () => query(["env"], (signal) => api.env({ signal })),
  runs: () => query(["runs"], (signal) => api.runs({ signal })),
  run: (name: string) => query(["run", name], (signal) => api.run(name, { signal })),
  caseReport: (at: { run: string; caseId: string; repeat?: number }) =>
    query(["run", at.run, "case", at.caseId, ...(at.repeat ? ["repeat", String(at.repeat)] : [])], (signal) =>
      api.runCase(at, { signal }),
    ),
  datasets: () => query(["datasets"], (signal) => api.datasets({ signal })),
  /** The default dataset is keyed by its file too, so it is cached once. */
  dataset: (datasetFile: string) => query(["dataset", datasetFile], (signal) => api.dataset(datasetFile, { signal })),
  datasetCase: (at: { datasetFile: string; caseId: string }) =>
    query(["dataset", at.datasetFile, "case", at.caseId], (signal) => api.datasetCase(at, { signal })),
  casePool: () => query(["case-pool"], (signal) => api.datasetCases({ signal })),
  /** An extraction job's status and result, as the Playground's `?job=` names it. */
  extractionJob: (id: string) => query(["job", id], (signal) => api.extractionJob(id, { signal })),
};

/** Forgets the dataset and its cases (a reload would 404); the list and case pool reload. */
export function forgetDataset(file: string): void {
  forget(keyOf("dataset", file));
  for (const prefix of [queries.datasets().key, queries.casePool().key]) invalidate(prefix);
}

/** After a dataset is created or edited, or a case added. */
export function invalidateDatasets(): void {
  for (const prefix of [queries.datasets().key, keyOf("dataset"), queries.casePool().key]) invalidate(prefix);
}
