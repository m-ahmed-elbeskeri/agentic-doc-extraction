/** The app's queries. Each one is built with its key and its request together, so a key always means
 *  the same request and the same type of answer. A key is a list of segments, each encoded and joined
 *  with ":", so `invalidate(prefix)` reaches every key that starts with that prefix. */
import type { Query } from "./cache";
import { forget, invalidate } from "./cache";
import { api } from "./client";

export type { Query };

/** Builds a key from its segments, each encoded, so a name that contains ":" stays one segment: run
 *  "x:case:y" has the key "run:x%3Acase%3Ay", which can never be mistaken for case "y" of run "x". */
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
