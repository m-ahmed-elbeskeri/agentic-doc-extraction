import type { ReactNode } from "react";
import { useMemo } from "react";

import type { Vocabulary } from "@/domain/labels";
import { makeLabels } from "@/domain/labels";

import { LabelsContext } from "./useLabels";

export function LabelsProvider({ template, children }: { template?: Vocabulary; children: ReactNode }) {
  const labels = useMemo(() => makeLabels(template), [template]);
  return <LabelsContext.Provider value={labels}>{children}</LabelsContext.Provider>;
}
