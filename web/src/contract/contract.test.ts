// @vitest-environment node
/**
 * The server's JSON (recorded by tests/integration/test_api_contract.py) against api/types.ts. The
 * check is tsc's: each recorded response is assigned to the type the app reads it as, so a field
 * the type requires that the server no longer sends, or sends as another type, fails the
 * type-check. Fields the types do not know are allowed (the assignments are not object literals).
 * When the API changes: AGX_UPDATE_CONTRACT=1 pytest tests/integration/test_api_contract.py, then
 * npm run check.
 */
import { describe, expect, it } from "vitest";

import type {
  Dataset,
  DatasetDeleted,
  DatasetDetail,
  DatasetInfo,
  EnvState,
  EvalResult,
  ExtractResponse,
  FieldStatus,
  JobState,
  JobStatus,
  Meta,
  NewCaseResult,
  PoolCase,
  RunCase,
  RunSummary,
  Severity,
  Strategy,
} from "@/api/types";

import caseAdded from "./case-added.json";
import dataset from "./dataset.json";
import datasetCase from "./dataset-case.json";
import datasetCases from "./dataset-cases.json";
import datasetDeleted from "./dataset-deleted.json";
import datasetSaved from "./dataset-saved.json";
import datasets from "./datasets.json";
import env from "./env.json";
import evalRun from "./eval-run.json";
import evalRunCase from "./eval-run-case.json";
import evalRuns from "./eval-runs.json";
import extract from "./extract.json";
import job from "./job.json";
import jobAccepted from "./job-accepted.json";
import jobCancelled from "./job-cancelled.json";
import meta from "./meta.json";

/** A type as JSON can carry it: TypeScript reads a JSON file's strings as `string` and its arrays
 *  as arrays, so string unions widen to string and tuples to arrays. Every key, its optionality
 *  and its JSON type still count; the unions are checked at run time below. */
type Json<T> = T extends string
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

const contract = {
  meta: meta satisfies Json<Meta>,
  datasets: datasets satisfies Json<DatasetInfo[]>,
  dataset: dataset satisfies Json<Dataset>,
  extract: extract satisfies Json<ExtractResponse>,
  evalRuns: evalRuns satisfies Json<RunSummary[]>,
  evalRun: evalRun satisfies Json<EvalResult>,
  evalRunCase: evalRunCase satisfies Json<RunCase>,
  datasetCase: datasetCase satisfies Json<DatasetDetail>,
  datasetCases: datasetCases satisfies Json<PoolCase[]>,
  datasetSaved: datasetSaved satisfies Json<DatasetInfo>,
  datasetDeleted: datasetDeleted satisfies Json<DatasetDeleted>,
  caseAdded: caseAdded satisfies Json<NewCaseResult>,
  env: env satisfies Json<EnvState>,
  jobAccepted: jobAccepted satisfies Json<JobStatus>,
  job: job satisfies Json<JobStatus>,
  jobCancelled: jobCancelled satisfies Json<JobStatus>,
};

/** The recorded jobs: queued and answered (202), polled to the end, and cancelled. */
const JOBS = [contract.jobAccepted, contract.job, contract.jobCancelled];
const JOB_STATES: JobState[] = ["queued", "running", "done", "failed", "cancelled"];

const STRATEGIES: Strategy[] = ["auto", "rules", "vlm", "hybrid"];
const SEVERITIES: Severity[] = ["error", "warning", "info"];
const STATUSES: FieldStatus[] = ["correct", "wrong", "missing", "unexpected"];

/** Every value under `key`, anywhere in `value`. */
function valuesOf(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value.flatMap((item) => valuesOf(item, key));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [
    ...(k === key ? [v] : []),
    ...valuesOf(v, key),
  ]);
}

describe("API contract", () => {
  it("sends only the strategies, severities and field results the types name", () => {
    const all = Object.values(contract);
    // `strategies` is the meta list; `strategy` the one a profile, report, case or run used.
    const strategies = all.flatMap((body) => [...valuesOf(body, "strategy"), ...valuesOf(body, "strategies").flat()]);
    expect(strategies.filter((s) => s !== undefined).every((s) => STRATEGIES.includes(s as Strategy))).toBe(true);
    expect(valuesOf(all, "severity").every((s) => SEVERITIES.includes(s as Severity))).toBe(true);
    const statuses = valuesOf([contract.extract.golden, contract.evalRun], "status");
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((s) => STATUSES.includes(s as FieldStatus))).toBe(true);
  });

  it("sends only the job states and kinds the types name, and where to poll when queuing one", () => {
    expect(JOBS.every((j) => JOB_STATES.includes(j.status as JobState))).toBe(true);
    expect(JOBS.map((j) => j.kind)).toEqual(["extract", "extract", "eval"]);
    expect(contract.jobAccepted.status_url).toContain("/api/jobs/");
    expect(contract.jobCancelled).toMatchObject({ status: "cancelled", stopping: false, name: "<eval-run>" });
  });

  it("marks the CI baselines among the runs", () => {
    expect(contract.evalRuns.map((r) => [r.name, r.baseline])).toEqual([
      ["<eval-run>", false],
      ["baseline:heldout-rules", true],
      ["baseline:rules", true],
    ]);
  });
});
