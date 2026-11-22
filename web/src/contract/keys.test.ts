// @vitest-environment node
/**
 * The recorded answers against api/types.ts, key by key, at run time. endpoints.ts has tsc
 * check that every key a type requires is there; this checks the other way round, which tsc
 * cannot (a JSON file may carry keys its type does not name): every key the server sends is one
 * the type knows, so a renamed field is caught, and every optional key turns up in at least one
 * recording, unless it is one only older saved runs lack (OLD_RUNS_ONLY). The recordings and their
 * types are contract/endpoints.ts's ENDPOINTS, the types read from it with the TypeScript compiler,
 * so there is no second list of recordings or keys to keep up to date.
 */
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { ENDPOINTS } from "./endpoints";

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

// endpoints.ts compiled with the app's own options (its "@/" paths, JSON imports): each entry's type
// is the `T` of its `Endpoint<T>`, read off the phantom `type` property.
const root = process.cwd();
const file = path.join(root, "src", "contract", "endpoints.ts");
const config = ts.readConfigFile(path.join(root, "tsconfig.json"), (f) => ts.sys.readFile(f));
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram([file], options);
const checker = program.getTypeChecker();
const source = program.getSourceFile(file);
if (!source) throw new Error("no contract/endpoints.ts");
const table = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!).find((s) => s.name === "ENDPOINTS");
if (!table) throw new Error("contract/endpoints.ts exports no ENDPOINTS");
/** Each entry's name and the type the app reads its recording as. */
const typed = checker
  .getTypeOfSymbol(table)
  .getProperties()
  .map((entry): [string, ts.Type] => {
    const phantom = checker.getTypeOfSymbol(entry).getProperty("type");
    if (!phantom) throw new Error(`ENDPOINTS["${entry.name}"] is not an Endpoint<T>`);
    return [entry.name, checker.getNonNullableType(checker.getTypeOfSymbol(phantom))];
  });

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

const findings: Findings = { unknown: [], optional: new Map() };
const recordings: Record<string, unknown> = Object.fromEntries(
  Object.entries(ENDPOINTS).map(([name, entry]) => [name, entry.recording]),
);
for (const [name, t] of typed) {
  // A list's items are named for the item type.
  const item = checker.isArrayType(t) ? checker.getTypeArguments(t as ts.TypeReference)[0] : undefined;
  walk(recordings[name], t, checker.typeToString(item ?? t), name, findings);
}

describe("recorded keys", () => {
  it("are read for every entry of the table, each as an object type the compiler resolved", () => {
    expect(typed.map(([name]) => name)).toEqual(Object.keys(ENDPOINTS));
    // An unresolved type (any, unknown) would let every key through unchecked.
    expect(typed.filter(([, t]) => !objectMembers(t).length).map(([name]) => name)).toEqual([]);
  });

  it("are all known to the type the app reads them as", () => {
    expect(findings.unknown).toEqual([]);
  });

  it("include every optional key, unless only older runs or other job states have it", () => {
    const never = [...findings.optional].filter(([k, seen]) => !seen && !OLD_RUNS_ONLY.has(k)).map(([k]) => k);
    expect(never).toEqual([]);
  });
});
