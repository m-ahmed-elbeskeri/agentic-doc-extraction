import { createContext, useContext } from "react";

import type { Labels } from "@/domain/labels";
import { makeLabels } from "@/domain/labels";

// Without a provider (tests, or before meta loads) fields get the fallback names.
export const LabelsContext = createContext<Labels>(makeLabels());

export const useLabels = (): Labels => useContext(LabelsContext);
