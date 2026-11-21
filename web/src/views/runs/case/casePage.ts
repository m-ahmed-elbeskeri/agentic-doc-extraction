/** What a run case's page view shows, worked out without React (CaseOnPage draws it): the
 *  mistakes Previous and Next step through, and the rows listed beside the page shown. */
import type { Field, FieldResult } from "../../../api/types";

/** The fields to list: "issues" (not correct) or every one. */
export type PageScope = "issues" | "all";

/** A field read (or an unread area) on the page, with its ground-truth result if it has one. */
export interface PageRow {
  field: Field;
  truth: FieldResult | undefined;
}

/** The mistakes that sit on a page, in `order` (the Mistakes tab's): what Previous and Next step
 *  through. A path with no field read, or one read off every page, is left out. */
export function locatedMistakes(fields: Field[], order: string[]): Field[] {
  const byPath = new Map<string, Field>();
  for (const f of fields) if (!byPath.has(f.path)) byPath.set(f.path, f);
  return order.flatMap((path) => {
    const f = byPath.get(path);
    return f?.page ? [f] : [];
  });
}

/** Where a step of `d` (1 next, -1 previous) from `focus` lands, wrapping round; from a field that
 *  is not one of them, the first (next) or the last (previous). Null when there are none. */
export function stepFrom(located: Field[], focus: string | null, d: number): string | null {
  if (!located.length) return null;
  const at = located.findIndex((f) => f.path === focus);
  const i = at < 0 ? (d > 0 ? 0 : located.length - 1) : (at + d + located.length) % located.length;
  return located[i]?.path ?? null;
}

/** The rows beside page `page`, in reading order (`fields` is already in it). Unread areas only
 *  where ground truth expected a value; for "issues", only fields not correct, or not labelled. */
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

/** How many mistakes have no place on any page (nothing was located for them). */
export const unplacedMistakes = (truth: FieldResult[], placed: ReadonlyMap<string, number>): number =>
  truth.filter((t) => t.status !== "correct" && !placed.has(t.path)).length;
