// @vitest-environment node
/**
 * The server's JSON (recorded by tests/integration/test_api_contract.py) against api/types.ts. The
 * type-check is tsc's, in endpoints.ts: each recorded response is given to the type the app reads
 * it as, so a field the type requires that the server no longer sends, or sends as another type,
 * fails it. Fields the types do not know pass there (keys.test.ts catches them). This checks what
 * JSON cannot carry to tsc (the string unions), and that the table lists every recording.
 * When the API changes: AGX_UPDATE_CONTRACT=1 pytest tests/integration/test_api_contract.py, then
 * npm run check.
 */
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { FieldStatus, JobState, Severity, Strategy } from "@/api/types";

import { ENDPOINTS } from "./endpoints";

const recorded = <N extends keyof typeof ENDPOINTS>(name: N): (typeof ENDPOINTS)[N]["recording"] =>
  ENDPOINTS[name].recording;

/** The recorded jobs: queued and answered (202), polled to the end, and cancelled. */
const JOBS = [recorded("job-accepted"), recorded("job"), recorded("job-cancelled")];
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
  it("lists every recording once, under its file's name", () => {
    const dir = new URL(".", import.meta.url);
    // requests.json is the request bodies' schemas (requests.test.ts), not an answer.
    const files = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "requests.json");
    expect(Object.keys(ENDPOINTS).sort()).toEqual(files.map((f) => f.slice(0, -".json".length)).sort());
    for (const [name, entry] of Object.entries(ENDPOINTS))
      expect(entry.recording, name).toEqual(JSON.parse(readFileSync(new URL(`${name}.json`, dir), "utf8")));
  });

  it("answers each route with one recording", () => {
    const routes = Object.values(ENDPOINTS).flatMap((e) => e.routes.map(([method, path]) => `${method} ${path}`));
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.filter((r, i) => routes.indexOf(r) !== i)).toEqual([]);
  });

  it("sends only the strategies, severities and field results the types name", () => {
    const all = Object.values(ENDPOINTS).map((e) => e.recording);
    // `strategies` is the meta list; `strategy` the one a profile, report, case or run used.
    const strategies = all.flatMap((body) => [...valuesOf(body, "strategy"), ...valuesOf(body, "strategies").flat()]);
    expect(strategies.filter((s) => s !== undefined).every((s) => STRATEGIES.includes(s as Strategy))).toBe(true);
    expect(valuesOf(all, "severity").every((s) => SEVERITIES.includes(s as Severity))).toBe(true);
    const statuses = valuesOf([recorded("extract").golden, recorded("eval-run")], "status");
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((s) => STATUSES.includes(s as FieldStatus))).toBe(true);
  });

  it("sends only the job states and kinds the types name, and where to poll when queuing one", () => {
    expect(JOBS.every((j) => JOB_STATES.includes(j.status as JobState))).toBe(true);
    expect(JOBS.map((j) => j.kind)).toEqual(["extract", "extract", "eval"]);
    expect(recorded("job-accepted").status_url).toContain("/api/jobs/");
    expect(recorded("job-cancelled")).toMatchObject({ status: "cancelled", stopping: false, name: "<eval-run>" });
  });

  it("marks the CI baselines among the runs", () => {
    expect(recorded("eval-runs").map((r) => [r.name, r.baseline])).toEqual([
      ["<eval-run>", false],
      ["baseline:heldout-rules", true],
      ["baseline:rules", true],
    ]);
  });
});
