/** A run page's tabs, and the options its change-against-B cells share. */
import type { Metric } from "@/lib/metrics/metric";

export const RUN_TABS = ["summary", "metrics", "fields", "config"] as const;

export type RunTab = (typeof RUN_TABS)[number];

/** The run tab the URL names; a link to a field or view opens Fields, anything else Summary. */
export const tabFrom = (p: URLSearchParams): RunTab => {
  const t = p.get("tab");
  if (t && (RUN_TABS as readonly string[]).includes(t)) return t as RunTab;
  return p.get("view") || p.get("field") ? "fields" : "summary";
};

/** A change in percentage points (a share shown as a percentage). */
export const POINTS = { unit: " pts", better: "up" as Metric<unknown>["better"], scale: 100 };
