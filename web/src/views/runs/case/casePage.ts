/** CaseOnPage's logic without React: the mistakes Previous / Next step through and the rows beside a page. */
import type { Field, FieldResult } from "@/api/types";

export type PageScope = "issues" | "all";

export interface PageRow {
  field: Field;
  truth: FieldResult | undefined;
}

/** Mistakes on a page, in `order`; a path with no field read, or none on any page, is left out. */
export function locatedMistakes(fields: Field[], order: string[]): Field[] {
  const byPath = new Map<string, Field>();
  for (const f of fields) if (!byPath.has(f.path)) byPath.set(f.path, f);
  return order.flatMap((path) => {
    const f = byPath.get(path);
    return f?.page ? [f] : [];
  });
}

/** A step of `d` (1 / -1) from `focus`, wrapping; from outside the list, the first or last. Null if empty. */
export function stepFrom(located: Field[], focus: string | null, d: number): string | null {
  if (!located.length) return null;
  const at = located.findIndex((f) => f.path === focus);
  const i = at < 0 ? (d > 0 ? 0 : located.length - 1) : (at + d + located.length) % located.length;
  return located[i]?.path ?? null;
}

/** Rows beside `page`, in reading order (`fields` already is). Unread areas only where ground truth
 *  expected a value; "issues" keeps only fields not correct or not labelled. */
export function pageRows(
  fields: Field[],
  truth: ReadonlyMap<string, FieldResult>,
  page: number,
  scope: PageScope,
): PageRow[] {
  return fields
    .filter((f) => f.page === page)
    .map((f) => ({ field: f, truth: truth.get(f.path) }))
    .filter((row) => !(row.field.missing && !row.truth))
    .filter((row) => scope === "all" || !row.truth || row.truth.status !== "correct");
}

export const unplacedMistakes = (truth: FieldResult[], placed: ReadonlyMap<string, number>): number =>
  truth.filter((t) => t.status !== "correct" && !placed.has(t.path)).length;
