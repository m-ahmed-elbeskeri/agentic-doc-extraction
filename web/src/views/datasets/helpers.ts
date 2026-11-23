/** Pure helpers for the Datasets pages' components (kept out of .tsx files for fast refresh). */
import { slugify } from "@/lib/slugify";

/** File-name stem: the server keeps a name only if ≤48 letters, digits and inner "-" (routes/datasets.py). */
export const slug = (name: string) => slugify(name, 48);

/** A note's page, written as a number or as text ("2"); anything else ("2-3", none) is on no one page. */
export const notePage = (page: number | string | undefined): number | null => {
  if (typeof page === "number") return Number.isInteger(page) ? page : null;
  return typeof page === "string" && /^\s*\d+\s*$/.test(page) ? Number(page) : null;
};

/** Asked with window.confirm, not a dialog: a leave guard must answer synchronously, before the navigation goes on. */
export const DISCARD = {
  dataset: "Discard your changes to this dataset?",
  label: "Discard your changes to this label?",
} as const;

export type ReadLabel = { label: Record<string, unknown>; problem: null } | { label: null; problem: string };

/** The label editor's text as a document to send, checked here so bad JSON never reaches the server. */
export function readLabel(text: string): ReadLabel {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { label: null, problem: `This is not valid JSON, so nothing was sent: ${why}` };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return { label: null, problem: "A label is one JSON object ({ ... }), so nothing was sent." };
  return { label: value as Record<string, unknown>, problem: null };
}

/** Whether two lists of case ids hold the same cases, in any order (untick and tick again is no change). */
export const sameCases = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && new Set(a).size === new Set([...a, ...b]).size;

/** The cases ticked, in the dataset's own order: those it had first, as it had them, then new ones in
 *  the order the labelled cases are listed (never the order they were ticked in). */
export function orderedCases(ticked: readonly string[], had: readonly string[], listed: readonly string[]): string[] {
  const on = new Set(ticked);
  const kept = had.filter((id) => on.has(id));
  const added = [
    ...listed.filter((id) => on.has(id) && !had.includes(id)),
    ...ticked.filter((id) => !had.includes(id) && !listed.includes(id)),
  ];
  return [...kept, ...new Set(added)];
}
