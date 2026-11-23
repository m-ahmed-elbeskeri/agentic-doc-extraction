/** The app's URLs, parsed and built in one place: `#/<view>/<arg>?<query>`. */

import { leaveGuards } from "./leaveGuards";

/** Pages in sidebar order (pages.tsx renders them). */
export const ROUTES = [
  { id: "playground", label: "Playground" },
  { id: "evaluate", label: "Evaluate" },
  { id: "runs", label: "Runs" },
  { id: "datasets", label: "Datasets" },
  { id: "settings", label: "Settings" },
] as const;
export type View = (typeof ROUTES)[number]["id"];
export const VIEWS: readonly View[] = ROUTES.map((r) => r.id);

export interface Route {
  view: View;
  arg: string | null; // a run name or dataset file
  /** The page an address names when it is none of the app's (`#/nowhere`): the app says so. */
  unknown?: string;
}

/** Bad percent-encoding ("%E0") is kept as written, so a hand-edited URL names an unknown run instead of throwing. */
const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const isView = (s: string | undefined): s is View => (VIEWS as readonly (string | undefined)[]).includes(s);

/** "#/runs/<name>?vs=x" -> { view: "runs", arg: name }; useHashParams reads the query. No address is the
 *  Playground; one naming no page of the app is `unknown` (drawn as "Page not found"). */
export function readRoute(hash: string = window.location.hash): Route {
  const [path = ""] = hash.split("?");
  const [, view, ...rest] = path.split("/");
  const arg = rest.join("/");
  if (view && !isView(view)) return { view: "playground", arg: null, unknown: decode(view) };
  return {
    view: isView(view) ? view : "playground",
    arg: arg ? decode(arg) : null,
  };
}

/** Dataset query keys: its file (Evaluate's choice, as in `#/datasets/<file>`) or its name (the Runs filter). */
export const DATASET_FILE = "dataset_file";
export const DATASET_NAME = "dataset_name";

const queryString = (params: Record<string, string | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const href = {
  playground: () => "#/playground",
  runs: () => "#/runs",
  run: (name: string, vs?: string | null, extra: Record<string, string | null | undefined> = {}) =>
    `#/runs/${encodeURIComponent(name)}${queryString({ vs, ...extra })}`,
  datasets: () => "#/datasets",
  dataset: (file: string, caseId?: string | null) =>
    `#/datasets/${encodeURIComponent(file)}${queryString({ case: caseId })}`,
  newDataset: () => "#/datasets/new",
  evaluate: (file?: string | null) => `#/evaluate${queryString({ [DATASET_FILE]: file })}`,
  settings: () => "#/settings",
};

export const pageHref = (view: View): string => `#/${view}`;

/** Navigate in-app (adds a history entry, like a link), if the page may be left. */
export const go = (to: string): void => {
  if (leaveGuards.mayLeave(to)) window.location.hash = to;
};
