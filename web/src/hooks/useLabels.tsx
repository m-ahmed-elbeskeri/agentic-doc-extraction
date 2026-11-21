/** The form's names for every page, from /api/meta: App wraps the pages in a LabelsProvider once
 *  meta has loaded, and components read them with `useLabels()`. */
import type { ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";

import type { Labels, Vocabulary } from "../lib/labels";
import { makeLabels } from "../lib/labels";

// Without a provider (tests, or before meta loads) fields get the fallback names.
const LabelsContext = createContext<Labels>(makeLabels());

export function LabelsProvider({ template, children }: { template?: Vocabulary; children: ReactNode }) {
  const labels = useMemo(() => makeLabels(template), [template]);
  return <LabelsContext.Provider value={labels}>{children}</LabelsContext.Provider>;
}

/** `{ groupOf, labelOf, fieldTitle }` for the template the server uses (lib/labels.ts makeLabels). */
export const useLabels = (): Labels => useContext(LabelsContext);
