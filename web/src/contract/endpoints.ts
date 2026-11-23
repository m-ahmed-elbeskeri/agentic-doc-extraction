/**
 * Every recorded answer of the API (contract/<name>.json, recorded by tests/integration/test_api_contract.py),
 * keyed by its file's name: the type the app reads it as, and the routes the server answers with it.
 * - tsc checks each recording against its type here (endpoint(): a field the type requires that the server
 *   no longer sends, or sends as another type, fails the type-check);
 * - contract.test.ts checks the string unions and that every recording is listed; keys.test.ts checks
 *   every key sent is one the type knows, reading each entry's type with the compiler;
 * - mock/mockApi.ts answers each route with its recording (`npm run dev:mock`, `npm run e2e:mock`).
 * A new endpoint: its client function and type (api/), its recording (the Python test's ENDPOINTS), one
 * entry here. The mock loads this file in Node (vite.config.ts), so it imports JSON (with its import
 * attribute, as Node wants) and types only.
 */
import type {
  CaseSaved,
  Dataset,
  DatasetDeleted,
  DatasetDetail,
  DatasetInfo,
  EnvState,
  EvalResult,
  ExtractResponse,
  JobStatus,
  Meta,
  NewCaseResult,
  PoolCase,
  RunCase,
  RunSummary,
} from "@/api/types";

import caseAdded from "./case-added.json" with { type: "json" };
import caseSaved from "./case-saved.json" with { type: "json" };
import dataset from "./dataset.json" with { type: "json" };
import datasetCase from "./dataset-case.json" with { type: "json" };
import datasetCases from "./dataset-cases.json" with { type: "json" };
import datasetDeleted from "./dataset-deleted.json" with { type: "json" };
import datasetSaved from "./dataset-saved.json" with { type: "json" };
import datasets from "./datasets.json" with { type: "json" };
import env from "./env.json" with { type: "json" };
import evalRun from "./eval-run.json" with { type: "json" };
import evalRunCase from "./eval-run-case.json" with { type: "json" };
import evalRunCaseRepeat from "./eval-run-case-repeat.json" with { type: "json" };
import evalRuns from "./eval-runs.json" with { type: "json" };
import extract from "./extract.json" with { type: "json" };
import job from "./job.json" with { type: "json" };
import jobAccepted from "./job-accepted.json" with { type: "json" };
import jobCancelled from "./job-cancelled.json" with { type: "json" };
import meta from "./meta.json" with { type: "json" };

/** A type as JSON can carry it: TypeScript reads a JSON file's strings as `string` and its arrays
 *  as arrays, so string unions widen to string and tuples to arrays. Every key, its optionality
 *  and its JSON type still count; contract.test.ts checks the unions at run time. */
export type Json<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends null | undefined
        ? T
        : T extends readonly (infer Item)[]
          ? Json<Item>[]
          : T extends object
            ? { [K in keyof T]: Json<T[K]> }
            : T;

/** A method and a path; each `:name` part is one path segment, which the mock hands its answer. */
export type Route = readonly [method: "GET" | "POST" | "PUT" | "DELETE", path: `/api/${string}`];

export interface Endpoint<T> {
  /** The recorded answer, as JSON carries it (`Json<T>`). */
  readonly recording: Json<T>;
  /** The requests the server answers with it; none for one only sent inside another. */
  readonly routes: readonly Route[];
  /** Never set: the type the app reads the recording as, for keys.test.ts to read with the compiler. */
  readonly type?: T;
}

/** An entry: `endpoint<Meta>(meta, ["GET", "/api/meta"])`. The recording must be a `Json<T>`, so tsc
 *  checks it as `meta satisfies Json<Meta>` would; T must be named (it is never inferred: left out,
 *  it is `never`, which no recording is). */
const endpoint = <T = never>(recording: NoInfer<Json<T>>, ...routes: Route[]): Endpoint<T> => ({
  recording,
  routes,
});

export const ENDPOINTS = {
  meta: endpoint<Meta>(meta, ["GET", "/api/meta"]),
  env: endpoint<EnvState>(env, ["GET", "/api/env"], ["PUT", "/api/env/:name"]),
  // An extraction is queued (job-accepted, POST /api/jobs) and arrives as the finished job's result.
  extract: endpoint<ExtractResponse>(extract),
  // POST /api/jobs is recorded; POST /api/eval answers the same way, for an evaluation.
  "job-accepted": endpoint<JobStatus>(jobAccepted, ["POST", "/api/jobs"], ["POST", "/api/eval"]),
  // Recorded without its result (that is extract.json).
  job: endpoint<JobStatus>(job, ["GET", "/api/jobs/:id"]),
  "job-cancelled": endpoint<JobStatus>(jobCancelled, ["DELETE", "/api/jobs/:id"]),
  "eval-runs": endpoint<RunSummary[]>(evalRuns, ["GET", "/api/eval/runs"]),
  "eval-run": endpoint<EvalResult>(evalRun, ["GET", "/api/eval/runs/:name"]),
  "eval-run-case": endpoint<RunCase>(evalRunCase, ["GET", "/api/eval/runs/:name/cases/:case"]),
  // The same route with ?repeat=k (one run of a document evaluated several times): the mock
  // answers it before the routes, as they match the path alone.
  "eval-run-case-repeat": endpoint<RunCase>(evalRunCaseRepeat),
  datasets: endpoint<DatasetInfo[]>(datasets, ["GET", "/api/datasets"]),
  "dataset-cases": endpoint<PoolCase[]>(datasetCases, ["GET", "/api/datasets/cases"]),
  "dataset-saved": endpoint<DatasetInfo>(datasetSaved, ["POST", "/api/datasets"], ["PUT", "/api/datasets/:file"]),
  "dataset-deleted": endpoint<DatasetDeleted>(datasetDeleted, ["DELETE", "/api/datasets/:file"]),
  dataset: endpoint<Dataset>(dataset, ["GET", "/api/dataset"]),
  "dataset-case": endpoint<DatasetDetail>(datasetCase, ["GET", "/api/dataset/:case"]),
  "case-added": endpoint<NewCaseResult>(caseAdded, ["POST", "/api/dataset"]),
  "case-saved": endpoint<CaseSaved>(caseSaved, ["PUT", "/api/dataset/:case"]),
};

/** A recording's name: its file in contract/, without `.json`. */
export type EndpointName = keyof typeof ENDPOINTS;
