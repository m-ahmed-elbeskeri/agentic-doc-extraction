import { createContext, useContext } from "react";

import type { Labels } from "@/lib/labels";
import { makeLabels } from "@/lib/labels";

// Without a provider (tests, or before meta loads) fields get the fallback names.
export const LabelsContext = createContext<Labels>(makeLabels());

export const useLabels = (): Labels => useContext(LabelsContext);
