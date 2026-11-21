/** Which of a case's fields its report lists, and in what order: pure, so the rules are tested
 *  without a DOM. */
import type { FieldResult } from "../../../api/types";

/** The case's mistakes, most urgent first: silent errors (nobody would look at them), then
 *  critical fields, then form order. */
export function mistakesFirst(fields: readonly FieldResult[], silent: ReadonlySet<string>): FieldResult[] {
  const rank = (f: FieldResult) => (silent.has(f.path) ? 0 : 2) + (f.critical ? 0 : 1);
  return fields
    .filter((f) => f.status !== "correct")
    .map((f, i) => ({ f, i }))
    .sort((x, y) => rank(x.f) - rank(y.f) || x.i - y.i)
    .map(({ f }) => f);
}

/** A field whose result differs from B's (one B has no result for counts as changed), in form
 *  order, with B's result beside it. */
export interface Changed {
  f: FieldResult;
  before?: FieldResult;
}

/** The fields whose result changed against B (`inB`: B's results by path); none when not comparing. */
export function changedAgainst(
  fields: readonly FieldResult[],
  inB: ReadonlyMap<string, FieldResult> | undefined,
): Changed[] {
  if (!inB) return [];
  return fields.map((f) => ({ f, before: inB.get(f.path) })).filter(({ f, before }) => before?.status !== f.status);
}
