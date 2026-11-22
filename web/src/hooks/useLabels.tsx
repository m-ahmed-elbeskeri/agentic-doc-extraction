import type { ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";

import type { Labels, Vocabulary } from "@/lib/labels";
import { makeLabels } from "@/lib/labels";

// Without a provider (tests, or before meta loads) fields get the fallback names.
const LabelsContext = createContext<Labels>(makeLabels());

export function LabelsProvider({ template, children }: { template?: Vocabulary; children: ReactNode }) {
  const labels = useMemo(() => makeLabels(template), [template]);
  return <LabelsContext.Provider value={labels}>{children}</LabelsContext.Provider>;
}

export const useLabels = (): Labels => useContext(LabelsContext);
