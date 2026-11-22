/** A case report's views, and the ids tying its view tabs to the body they switch. */

/** How a case's fields are shown; Changed only while comparing with another run. */
export const CASE_VIEWS = ["mistakes", "changed", "page", "all"] as const;

export type CaseView = (typeof CASE_VIEWS)[number];

export const isCaseView = (v: string | null): v is CaseView => (CASE_VIEWS as readonly (string | null)[]).includes(v);

/** Ids tying the view tabs to the case body they switch; made once by CaseReport, as two components draw them. */
export interface CaseViewIds {
  body: string;
  tab: (v: CaseView) => string;
}

export const caseViewIds = (base: string): CaseViewIds => ({
  body: `${base}body`,
  tab: (v) => `${base}view-${v}`,
});
