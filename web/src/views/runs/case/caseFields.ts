import type { FieldResult } from "@/api/types";

/** Mistakes, most urgent first: silent errors, then critical fields, then form order. */
export function mistakesFirst(fields: readonly FieldResult[], silent: ReadonlySet<string>): FieldResult[] {
  const rank = (f: FieldResult) => (silent.has(f.path) ? 0 : 2) + (f.critical ? 0 : 1);
  return fields
    .filter((f) => f.status !== "correct")
    .map((f, i) => ({ f, i }))
    .sort((x, y) => rank(x.f) - rank(y.f) || x.i - y.i)
    .map(({ f }) => f);
}

/** A field whose result differs from B's (or that B lacks), with B's result beside it. */
export interface Changed {
  f: FieldResult;
  before?: FieldResult;
}

/** Fields whose result changed against B (`inB`), in form order; none when not comparing. */
export function changedAgainst(
  fields: readonly FieldResult[],
  inB: ReadonlyMap<string, FieldResult> | undefined,
): Changed[] {
  if (!inB) return [];
  return fields.map((f) => ({ f, before: inB.get(f.path) })).filter(({ f, before }) => before?.status !== f.status);
}
