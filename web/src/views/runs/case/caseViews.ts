/** A case report's views, and which one a URL names. */

/** How a case's fields are shown; Changed only while comparing with another run. */
export const CASE_VIEWS = ["mistakes", "changed", "page", "all"] as const;

export type CaseView = (typeof CASE_VIEWS)[number];

export const isCaseView = (v: string | null): v is CaseView => (CASE_VIEWS as readonly (string | null)[]).includes(v);
