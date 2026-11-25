import type { Field, FieldResult, FieldStatus, Issue, Report, Severity } from "@/api/types";

/** A React key for a check shown in a list: its code and message (one field can have several). */
export const issueKey = (issue: Pick<Issue, "code" | "message">): string => `${issue.code}:${issue.message}`;

export const STATUSES: FieldStatus[] = ["correct", "wrong", "missing", "unexpected"];

/** True for any ground-truth mistake; false when unlabelled. */
export const isMistake = (truth: { status: FieldStatus } | undefined): boolean =>
  truth !== undefined && truth.status !== "correct";

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Most severe first, for `sort`. */
export const bySeverity = (a: { severity: Severity }, b: { severity: Severity }): number =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];

/** Paths whose values a check kept out of the output. */
export const quarantinedPaths = (issues: Issue[] | undefined): Set<string> =>
  new Set((issues ?? []).flatMap((i) => (i.code === "QUARANTINED" && i.path ? [i.path] : [])));

/** The one definition of "flagged": `review.flagged_paths`, limited to the paths `scored` has rows for when given. */
export function flaggedPaths(
  review: { flagged_paths?: string[] } | null | undefined,
  scored?: readonly { path: string }[],
): Set<string> {
  const paths = review?.flagged_paths ?? [];
  if (!scored) return new Set(paths);
  const known = new Set(scored.map((f) => f.path));
  return new Set(paths.filter((p) => known.has(p)));
}

/** Read fields plus unread areas that truth expects or a check flagged, sorted by page, then top, then left. */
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

/** `[name, fields]` per `groupOf` name, in form order. By name, not section, so two trustee records are two groups. */
export function bySection<T extends { path: string }>(fields: T[], groupOf: (path: string) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const f of fields) {
    const name = groupOf(f.path);
    out.set(name, [...(out.get(name) ?? []), f]);
  }
  return [...out.entries()];
}

/** Leaf paths of a JSON document, in the same format as the eval ("a.b[0].c"). */
export const flatten = (value: unknown, prefix = ""): [string, unknown][] => {
  if (Array.isArray(value)) return value.flatMap((v, i) => flatten(v, `${prefix}[${i}]`));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) => flatten(v, prefix ? `${prefix}.${k}` : k));
  return [[prefix, value]];
};

/** Confidence bands: `high` and above is trusted, below `mid` is weak; the pipeline's review threshold scale. */
export const CONFIDENCE = { high: 0.9, mid: 0.75 } as const;

export const confidenceBand = (c: number): "high" | "mid" | "low" =>
  c >= CONFIDENCE.high ? "high" : c >= CONFIDENCE.mid ? "mid" : "low";

/** How a field's box on the page looks (PageViewer's class): nothing read, else its result against
 *  ground truth when it has one (confidence is then in the tooltip), else its confidence band. */
export const boxLook = (
  field: Pick<Field, "missing" | "confidence">,
  result: { status: FieldStatus } | undefined,
): "box-missing" | "box-wrong" | "box-ok" | "box-high" | "box-mid" | "box-low" => {
  if (field.missing) return "box-missing";
  if (result) return isMistake(result) ? "box-wrong" : "box-ok";
  return `box-${confidenceBand(field.confidence)}`;
};
