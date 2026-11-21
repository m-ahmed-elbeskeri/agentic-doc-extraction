import type { Field, FieldResult, FieldStatus, Issue, Report, Severity } from "../api/types";

/** Every result a field can have against ground truth, in the order the pages list them. */
export const STATUSES: FieldStatus[] = ["correct", "wrong", "missing", "unexpected"];

/** Whether ground truth says a field is not right (a mistake of any kind); false for no label. */
export const isMistake = (truth: { status: FieldStatus } | undefined): boolean =>
  truth !== undefined && truth.status !== "correct";

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Most severe first, for `sort`: checks, or anything ranked by a check's severity. */
export const bySeverity = (a: { severity: Severity }, b: { severity: Severity }): number =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];

/** The paths whose values a check kept out of the output (the Playground's and a run's pages). */
export const quarantinedPaths = (issues: Issue[] | undefined): Set<string> =>
  new Set((issues ?? []).flatMap((i) => (i.code === "QUARANTINED" && i.path ? [i.path] : [])));

/** The fields a check sent for review, right or wrong: a report's or a run case's
 *  `review.flagged_paths`. Given `scored` (ground truth's results), only the paths it scores: a
 *  flagged path with no ground-truth entry has no row to show. One definition of "flagged" for
 *  the Playground and the run pages. */
export function flaggedPaths(
  review: { flagged_paths?: string[] } | null | undefined,
  scored?: readonly { path: string }[],
): Set<string> {
  const paths = review?.flagged_paths ?? [];
  if (!scored) return new Set(paths);
  const known = new Set(scored.map((f) => f.path));
  return new Set(paths.filter((p) => known.has(p)));
}

/** Read fields plus the unread answer areas worth showing (ground truth expects them, or a check
 *  flagged them), in reading order: page, then top to bottom, then left to right. */
export function withGaps(report: Report, truth?: FieldResult[]): Field[] {
  const truthMissing = new Set((truth ?? []).filter((f) => f.status === "missing").map((f) => f.path));
  const withIssue = new Set(report.issues.map((i) => i.path));
  const gaps = (report.unread ?? [])
    .filter((u) => truthMissing.has(u.path) || withIssue.has(u.path))
    .map((u): Field => ({
      path: u.path,
      value: null,
      raw: null,
      confidence: 0,
      source: "",
      page: u.page,
      bbox: u.bbox,
      kind: "",
      notes: [],
      missing: true,
    }));
  // Fields with no page or box sort last, after everything placed.
  const pos = (f: Field) => ({ page: f.page ?? 99, y: f.bbox?.[1] ?? 2, x: f.bbox?.[0] ?? 2 });
  return [...report.fields, ...gaps].sort((a, b) => {
    const p = pos(a);
    const q = pos(b);
    return p.page - q.page || p.y - q.y || p.x - q.x;
  });
}

/** Fields by the section or record they belong to (`groupOf`'s name for them), in form order:
 *  one `[name, fields]` per name. Grouped by name, not by output section, so two trustee records
 *  are two groups, as their headings in the tables are. */
export function bySection<T extends { path: string }>(fields: T[], groupOf: (path: string) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const f of fields) {
    const name = groupOf(f.path);
    out.set(name, [...(out.get(name) ?? []), f]);
  }
  return [...out.entries()];
}
