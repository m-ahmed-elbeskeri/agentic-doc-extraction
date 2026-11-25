import type { ExtractResponse, Field, FieldResult, Issue } from "@/api/types";
import { bySeverity, flaggedPaths, quarantinedPaths } from "@/domain/fields";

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

/** A new result opens on the first page with a field needing review, else with values, on Fields,
 *  with nothing selected (a field of the old result may not exist in it). Only the scope is kept. */
export function openOn(view: PanelView, result: ExtractResponse): PanelView {
  const { fields, metrics } = result.report;
  const first = metrics.review.flagged_paths
    .map((p) => fields.find((f) => f.path === p)?.page)
    .find((p): p is number => !!p);
  return {
    ...INITIAL_VIEW,
    scope: view.scope,
    page: first ?? fields.find((f) => f.page)?.page ?? 1,
    openNote: first ? "first page with a field to review" : null,
  };
}

/** Selects a field everywhere (all pages for one on none; Fields tab unless `keepTab`); null clears. */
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

/** Turns to `page`, dropping the note on why the viewer opened where it did. */
export function turnTo(view: PanelView, page: number): PanelView {
  return { ...view, page, openNote: null };
}
