/** The Playground panels' state and what they look up: the tabs, each field's checks and ground
 *  truth (`contextOf`), and which page, field and tab are shown (`PanelView`). Pure. */
import type { ExtractResponse, Field, FieldResult, Issue } from "../../api/types";
import { bySeverity, flaggedPaths, quarantinedPaths } from "../../lib/fields";

export type Tab = "fields" | "issues" | "json" | "golden";
export const TABS: Tab[] = ["fields", "issues", "json", "golden"];

export const TAB_LABEL: Record<Tab, string> = {
  fields: "Fields",
  issues: "Checks",
  json: "JSON",
  golden: "Ground truth",
};

export interface Context {
  checks: Map<string, Issue[]>; // issues per output path, most severe first
  quarantined: Set<string>; // values kept out of the output
  truth: Map<string, FieldResult>; // ground-truth result per path, when the file is in the dataset
  flagged: Set<string>; // fields a check sent for review
}

/** What the panels look up per field: its checks, whether it was kept out, its ground truth. */
export function contextOf(result: ExtractResponse | null): Context {
  const checks = new Map<string, Issue[]>();
  for (const i of result?.report.issues ?? []) {
    if (i.path) checks.set(i.path, [...(checks.get(i.path) ?? []), i].sort(bySeverity));
  }
  return {
    checks,
    quarantined: quarantinedPaths(result?.report.issues),
    truth: new Map((result?.golden?.fields ?? []).map((f) => [f.path, f])),
    flagged: flaggedPaths(result?.report.metrics.review),
  };
}

/** What the result panels show: the page, the field picked, which tab and which fields. */
export interface PanelView {
  page: number;
  selected: string | null;
  flash: number; // bumps on every locate, so locating the same field flashes it again
  scope: "page" | "all";
  tab: Tab;
  openNote: string | null; // why the viewer opened on this page
}

export const INITIAL_VIEW: PanelView = {
  page: 1,
  selected: null,
  flash: 0,
  scope: "page",
  tab: "fields",
  openNote: null,
};

/** A new result opens on the page of the first field that needs review, else the first page
 *  with values, on the Fields tab. */
export function openOn(view: PanelView, result: ExtractResponse): PanelView {
  const { fields, metrics } = result.report;
  const first = metrics.review.flagged_paths
    .map((p) => fields.find((f) => f.path === p)?.page)
    .find((p): p is number => !!p);
  return {
    ...view,
    page: first ?? fields.find((f) => f.page)?.page ?? 1,
    openNote: first ? "first page with a field to review" : null,
    tab: "fields",
  };
}

/** Select a field everywhere: its page (or every page, for a field on none), the Fields tab
 *  unless `keepTab`, and a flash of its row. Null clears the selection. */
export function locate(view: PanelView, fields: Field[], path: string | null, keepTab = false): PanelView {
  if (!path) return { ...view, selected: null, openNote: null };
  const page = fields.find((f) => f.path === path)?.page;
  return {
    ...view,
    selected: path,
    openNote: null,
    page: page ?? view.page,
    scope: page ? view.scope : "all",
    tab: keepTab ? view.tab : "fields",
    flash: view.flash + 1,
  };
}
