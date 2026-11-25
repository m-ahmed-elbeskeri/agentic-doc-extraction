import type { EvalCase, FieldResult, FieldStatus } from "@/api/types";
import { STATUSES } from "@/domain/fields";
import { toggle } from "@/lib/lists";

import type { PageScope } from "./casePage";
import type { CaseView } from "./caseViews";
import { isCaseView } from "./caseViews";

/** The page view's choices (page: null follows the focused field), valid while `focus` holds. */
export interface PageChoice {
  focus: string | null;
  page: number | null;
  scope: PageScope;
}

export interface CaseViewState {
  /** The view asked for, kept even when not offered yet (Changed before the compared run loads). */
  view: CaseView;
  filter: FieldStatus[]; // the results listed in All fields
  flaggedOnly: boolean; // All fields: only those sent for review
  focus: string | null; // the field picked
  pulse: number; // bumps on every pick, so picking the same field flashes it again
  pageChoice: PageChoice | null; // none yet, since the page view was last opened
}

/** The URL's part for this case; null when it names another case. */
export interface Address {
  view: CaseView | null;
  focus: string | null;
  flaggedOnly: boolean;
}

export type CaseViewAction =
  | { type: "view"; view: CaseView }
  | { type: "focus"; path: string | null }
  | { type: "locate"; path: string } // show a field on the page
  | { type: "pick"; field: FieldResult; shown: CaseView; changed: boolean; flagged: boolean } // from the grid
  | { type: "status"; status: FieldStatus } // tick or untick a result in All fields
  | { type: "flaggedOnly" }
  | { type: "sections" } // All fields, unfiltered: to jump to a section
  | { type: "pageView"; page: number | null; scope: PageScope }; // the page view's page or list, as shown

export const viewsFor = (comparing: boolean): CaseView[] => [
  "mistakes",
  ...(comparing ? (["changed"] as const) : []),
  "page",
  "all",
];

export const shownView = (asked: CaseView, offered: CaseView[], fallback: CaseView): CaseView =>
  offered.includes(asked) ? asked : fallback;

export function readAddress(params: URLSearchParams, evalCase: EvalCase): Address | null {
  const id = params.get("case");
  if (id && id !== evalCase.id) return null;
  const view = params.get("view");
  const field = params.get("field");
  return {
    view: isCaseView(view) ? view : null,
    focus: field && evalCase.fields.some((f) => f.path === field) ? field : null,
    flaggedOnly: params.get("review") === "1",
  };
}

/** The URL params for a state (null removes one). The review filter survives other views. */
export const toAddress = (s: Pick<CaseViewState, "view" | "focus" | "flaggedOnly">, caseId: string) => ({
  case: caseId,
  view: s.view,
  field: s.focus,
  review: s.flaggedOnly ? "1" : null,
});

export type LocalState = Pick<CaseViewState, "filter" | "pulse" | "pageChoice">;

export const INITIAL_LOCAL: LocalState = { filter: STATUSES, pulse: 0, pageChoice: null };

/** Choices hold while their field stays focused; a new focus follows it, listing all if "Not correct" would hide it. */
export function pageViewOf(
  choice: PageChoice | null,
  focus: string | null,
  status: FieldStatus | undefined,
): { page: number | null; scope: PageScope } {
  if (choice && choice.focus === focus) return { page: choice.page, scope: choice.scope };
  const listAll = focus !== null && (status === undefined || status === "correct");
  return { page: null, scope: listAll ? "all" : (choice?.scope ?? "issues") };
}

export const stateFrom = (params: URLSearchParams, evalCase: EvalCase, fallback: CaseView, local: LocalState) => {
  const address = readAddress(params, evalCase);
  return {
    view: address?.view ?? fallback,
    flaggedOnly: address?.flaggedOnly ?? false,
    focus: address?.focus ?? null,
    ...local,
  } satisfies CaseViewState;
};

/** Applies an action; a view change resets the page view, a focus change drops the chosen page. */
export function caseViewReducer(s: CaseViewState, action: CaseViewAction): CaseViewState {
  const next = step(s, action);
  if (next.view !== s.view) return { ...next, pageChoice: null };
  if (next.focus !== s.focus && next.pageChoice) return { ...next, pageChoice: { ...next.pageChoice, page: null } };
  return next;
}

function step(s: CaseViewState, action: CaseViewAction): CaseViewState {
  switch (action.type) {
    case "view":
      return { ...s, view: action.view };
    case "focus":
      return { ...s, focus: action.path };
    case "locate":
      return { ...s, view: "page", focus: action.path };
    case "pick": {
      const { status, path } = action.field;
      let view = action.shown;
      if (view === "mistakes" && status === "correct") view = "all";
      if (view === "changed" && !action.changed) view = status === "correct" ? "all" : "mistakes";
      const filter = view === "all" && !s.filter.includes(status) ? [...s.filter, status] : s.filter;
      return { ...s, view, filter, flaggedOnly: s.flaggedOnly && action.flagged, focus: path, pulse: s.pulse + 1 };
    }
    case "status":
      return { ...s, filter: toggle(s.filter, action.status) };
    case "flaggedOnly":
      return { ...s, flaggedOnly: !s.flaggedOnly };
    case "sections":
      return { ...s, view: "all", filter: STATUSES, flaggedOnly: false };
    case "pageView":
      return { ...s, pageChoice: { focus: s.focus, page: action.page, scope: action.scope } };
  }
}
