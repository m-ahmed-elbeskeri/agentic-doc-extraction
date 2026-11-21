/** The run page's tabs, and which one a URL names. */

export const RUN_TABS = ["summary", "metrics", "fields", "config"] as const;

export type RunTab = (typeof RUN_TABS)[number];

/** The run tab the URL names; a link to a field or view opens Fields, anything else Summary. */
export const tabFrom = (p: URLSearchParams): RunTab => {
  const t = p.get("tab");
  if (t && (RUN_TABS as readonly string[]).includes(t)) return t as RunTab;
  return p.get("view") || p.get("field") ? "fields" : "summary";
};
