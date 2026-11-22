import { createContext } from "react";

import type { Metric } from "@/lib/metrics/metric";

/** A change in percentage points (a share shown as a percentage). */
export const POINTS = { unit: " pts", better: "up" as Metric<unknown>["better"], scale: 100 };

// Case-by-case table: cells show only the change, with B's figure in the tooltip.
export const DeltaOnly = createContext(false);
