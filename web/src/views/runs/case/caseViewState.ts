/** What a case report shows (view, filters, focused field, the page view's page and list) and
 *  the rules for changing it. The view, field and review filter live in the URL; the reducer
 *  gives the next state, and `toAddress` the part of it to write there. Pure, so the rules are
 *  tested without rendering. */
import type { EvalCase, FieldResult, FieldStatus } from "../../../api/types";
import { STATUSES } from "../../../lib/fields";
import { toggle } from "../../../lib/lists";
import type { PageScope } from "./casePage";
import type { CaseView } from "./caseViews";
import { isCaseView } from "./caseViews";

/** The page view's own choices: the page turned to (null: the focused field's) and which fields
 *  are listed, made while `focus` was the field picked. */
export interface PageChoice {
  focus: string | null;
  page: number | null;
  scope: PageScope;
}

export interface CaseViewState {
  /** The view asked for (by a link or a click). Kept even while the case cannot show it: a link
   *  to Changed arrives before the compared run has loaded. */
  view: CaseView;
  filter: FieldStatus[]; // the results listed in All fields
  flaggedOnly: boolean; // All fields: only those sent for review
  focus: string | null; // the field picked
  pulse: number; // bumps on every pick, so picking the same field flashes it again
  pageChoice: PageChoice | null; // none yet, since the page view was last opened
}

/** What the URL says about this case. Null for a link to another case. */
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

/** The views a case offers: Changed only when comparing with another run. */
export const viewsFor = (comparing: boolean): CaseView[] => [
  "mistakes",
  ...(comparing ? (["changed"] as const) : []),
  "page",
  "all",
];

/** The view shown: the one asked for if the case offers it, else the fallback. */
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

/** The params this state puts in the URL (null removes one). The review filter is kept while
 *  another view is shown, so coming back to All fields finds it as it was left. */
export const toAddress = (s: Pick<CaseViewState, "view" | "focus" | "flaggedOnly">, caseId: string) => ({
  case: caseId,
  view: s.view,
  field: s.focus,
  review: s.flaggedOnly ? "1" : null,
});

/** The state that is not in the URL: the result filter, the flash counter and the page
 *  view's choices. */
export type LocalState = Pick<CaseViewState, "filter" | "pulse" | "pageChoice">;

export const INITIAL_LOCAL: LocalState = { filter: STATUSES, pulse: 0, pageChoice: null };

/** What the page view shows of its choices, given the field focused and its result. Its choices
 *  hold while that field stays focused; once another is (a click, a link, Back), the page follows
 *  it (null), and a field the "Not correct" list leaves out (a correct one, or one with no ground
 *  truth) has every field listed, so its row is there to see. */
export function pageViewOf(
  choice: PageChoice | null,
  focus: string | null,
  status: FieldStatus | undefined,
): { page: number | null; scope: PageScope } {
  if (choice && choice.focus === focus) return { page: choice.page, scope: choice.scope };
  const listAll = focus !== null && (status === undefined || status === "correct");
  return { page: null, scope: listAll ? "all" : (choice?.scope ?? "issues") };
}

/** The state shown, from the URL and the local part: a link may name this case's view and
 *  field; otherwise it opens on `fallback`. */
export const stateFrom = (params: URLSearchParams, evalCase: EvalCase, fallback: CaseView, local: LocalState) => {
  const address = readAddress(params, evalCase);
  return {
    view: address?.view ?? fallback,
    flaggedOnly: address?.flaggedOnly ?? false,
    focus: address?.focus ?? null,
    ...local,
  } satisfies CaseViewState;
};

/** The next state, then the page view's rules: another view starts the page view afresh (as
 *  opening it always has), and another field focused drops the page turned to, so the page view
 *  follows the field (pageViewOf). */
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
      // Show the field in the view shown if it is there, else in one that has it.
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
