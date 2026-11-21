// @vitest-environment node
/**
 * The recorded answers against api/types.ts, key by key, at run time. contract.test.ts has tsc
 * check that every key a type requires is there; this checks the other way round, which tsc
 * cannot (a JSON file may carry keys its type does not name): every key the server sends is one
 * the type knows, so a renamed field is caught, and every optional key turns up in at least one
 * recording, unless it is one only older saved runs lack (OLD_RUNS_ONLY). The types are read with
 * the TypeScript compiler, so there is no second list of keys to keep up to date.
 */
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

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

/** Each recording, and the type the app reads it as (an array of it for a list). */
const RECORDED: [string, unknown, string][] = [
  ["meta", meta, "Meta"],
  ["datasets", datasets, "DatasetInfo[]"],
  ["dataset", dataset, "Dataset"],
  ["dataset-case", datasetCase, "DatasetDetail"],
  ["dataset-cases", datasetCases, "PoolCase[]"],
  ["dataset-saved", datasetSaved, "DatasetInfo"],
  ["dataset-deleted", datasetDeleted, "DatasetDeleted"],
  ["case-added", caseAdded, "NewCaseResult"],
  ["env", env, "EnvState"],
  ["extract", extract, "ExtractResponse"],
  ["eval-runs", evalRuns, "RunSummary[]"],
  ["eval-run", evalRun, "EvalResult"],
  ["eval-run-case", evalRunCase, "RunCase"],
  ["job-accepted", jobAccepted, "JobStatus"],
  ["job", job, "JobStatus"],
  ["job-cancelled", jobCancelled, "JobStatus"],
];

/** Optional because older saved runs, or jobs in other states, lack them; the current recordings
 *  do not show them. Anything else optional and never sent is a key the server renamed or dropped. */
const OLD_RUNS_ONLY = new Set([
  "JobStatus.result", // only a finished job, polled
  "JobStatus.status_url", // only the answer that queued it
  "JobStatus.name", // only an evaluation's job
  "EvalCase.trace",
  "RunMetrics.cost.estimated", // only a hand-off provider's run
  "Field.repairs",
  "Field.missing",
  "EnvVar.kind",
  "EnvVar.default",
  "EnvVar.must_exist",
  "EnvVar.effective",
  "EnvVar.exists",
  "Tunable.options",
  "Tunable.min",
  "Tunable.max",
  "Tunable.step",
  "Tunable.help",
  "Tunable.model_only",
  "RunConfig.overrides",
]);

const file = path.join(process.cwd(), "src", "api", "types.ts");
const program = ts.createProgram([file], { strict: true, target: ts.ScriptTarget.ES2022 });
const checker = program.getTypeChecker();
const source = program.getSourceFile(file);
if (!source) throw new Error("no api/types.ts");
const exported = new Map<string, ts.Type>();
for (const sym of checker.getExportsOfModule(checker.getSymbolAtLocation(source)!))
  exported.set(sym.name, checker.getDeclaredTypeOfSymbol(sym));

/** "Owner.prop" for a property: its interface's name, or the path to an inline object type. */
const keyName = (owner: string, prop: string) => `${owner}.${prop}`;

interface Findings {
  unknown: string[]; // recorded keys the type does not name
  optional: Map<string, boolean>; // optional properties, and whether a recording had them
}

function objectMembers(t: ts.Type): ts.Type[] {
  if (t.isUnion()) return t.types.flatMap(objectMembers);
  if (t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) return [];
  return t.flags & ts.TypeFlags.Object ? [t] : [];
}

function walk(value: unknown, t: ts.Type, owner: string, where: string, out: Findings): void {
  if (value === null || typeof value !== "object") return;
  const candidates = objectMembers(t);
  if (!candidates.length) return;
  if (Array.isArray(value)) {
    const array = candidates.find((c) => checker.isArrayType(c));
    const element = array && checker.getTypeArguments(array as ts.TypeReference)[0];
    if (element) value.forEach((v, i) => walk(v, element, owner, `${where}[${i}]`, out));
    return;
  }
  const objects = candidates.filter((c) => !checker.isArrayType(c));
  // Of several object shapes (a union), the one that knows the most of the keys sent.
  const keys = Object.keys(value);
  const shape = objects
    .map((c) => ({ c, known: keys.filter((k) => c.getProperty(k)).length }))
    .sort((a, b) => b.known - a.known)[0]?.c;
  if (!shape) return;
  const index = shape.getStringIndexType();
  const named = shape.aliasSymbol?.name ?? shape.getSymbol()?.name;
  const here = named && named !== "__type" ? named : owner;
  for (const prop of shape.getProperties()) {
    if (!(prop.flags & ts.SymbolFlags.Optional)) continue;
    const k = keyName(here, prop.name);
    out.optional.set(k, (out.optional.get(k) ?? false) || Object.hasOwn(value, prop.name));
  }
  for (const [k, v] of Object.entries(value)) {
    const prop = shape.getProperty(k);
    if (prop) walk(v, checker.getTypeOfSymbol(prop), keyName(here, k), `${where}.${k}`, out);
    else if (index) walk(v, index, `${here}[]`, `${where}.${k}`, out);
    else out.unknown.push(`${where}.${k} (not in ${here})`);
  }
}

function typeOf(name: string): ts.Type {
  const t = exported.get(name);
  if (!t) throw new Error(`no type ${name} in api/types.ts`);
  return t;
}

const findings: Findings = { unknown: [], optional: new Map() };
for (const [name, value, type] of RECORDED) {
  const one = typeOf(type.replace("[]", ""));
  // A list: each item against the item type.
  if (type.endsWith("[]") && Array.isArray(value))
    value.forEach((v, i) => walk(v, one, type.slice(0, -2), `${name}[${i}]`, findings));
  else walk(value, one, type, name, findings);
}

describe("recorded keys", () => {
  it("are all known to the type the app reads them as", () => {
    expect(findings.unknown).toEqual([]);
  });

  it("include every optional key, unless only older runs or other job states have it", () => {
    const never = [...findings.optional].filter(([k, seen]) => !seen && !OLD_RUNS_ONLY.has(k)).map(([k]) => k);
    expect(never).toEqual([]);
  });
});
