import type { CaseView } from "./caseViews";

/** Ids tying the view tabs to the case body they switch; made once by CaseReport, as two components draw them. */
export interface CaseViewIds {
  body: string;
  tab: (v: CaseView) => string;
}

export const caseViewIds = (base: string): CaseViewIds => ({
  body: `${base}body`,
  tab: (v) => `${base}view-${v}`,
});
