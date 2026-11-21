/** The app's URLs, parsed and built in one place. Routes live in the hash:
 *  `#/<view>/<arg>?<query>`, e.g. `#/runs/<name>?vs=<other>&tab=fields`. */

import { mayLeave } from "./address";

/** The app's pages, in sidebar order: each one's URL segment and name (pages.tsx renders them). */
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
}

/** A URL part as written, when it is not valid percent-encoding ("%E0"): a hand-edited
 *  URL then names a run that is not found, rather than throwing while the app renders. */
const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const isView = (s: string | undefined): s is View => (VIEWS as readonly (string | undefined)[]).includes(s);

/** "#/runs/<name>?vs=<other>" -> { view: "runs", arg: name }; the query is read with the other
 *  params (hooks/useAddress useHashParams). Unknown views open the Playground. */
export function readRoute(hash: string = window.location.hash): Route {
  const [path = ""] = hash.split("?");
  const [, view, ...rest] = path.split("/");
  const arg = rest.join("/");
  return {
    view: isView(view) ? view : "playground",
    arg: arg ? decode(arg) : null,
  };
}

/** URL query keys for a dataset: its file (Evaluate's choice, as `#/datasets/<file>` names it) or
 *  its name (the Runs filter, as runs record it). */
export const DATASET_FILE = "dataset_file";
export const DATASET_NAME = "dataset_name";

const q = (params: Record<string, string | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const href = {
  playground: () => "#/playground",
  runs: () => "#/runs",
  /** A run, optionally compared with another (`vs`), keeping any extra query (tab, case...). */
  run: (name: string, vs?: string | null, extra: Record<string, string | null | undefined> = {}) =>
    `#/runs/${encodeURIComponent(name)}${q({ vs, ...extra })}`,
  datasets: () => "#/datasets",
  /** A dataset, optionally open on one of its cases (`case`). */
  dataset: (file: string, caseId?: string | null) => `#/datasets/${encodeURIComponent(file)}${q({ case: caseId })}`,
  newDataset: () => "#/datasets/new",
  /** The Evaluate page, with a dataset file chosen unless it is the default. */
  evaluate: (file?: string | null) => `#/evaluate${q({ [DATASET_FILE]: file })}`,
  settings: () => "#/settings",
};

/** Each page's own URL, for the sidebar. */
export const pageHref = (view: View): string => `#/${view}`;

/** Go to a URL in the app (adds a history entry, like a link). */
export const go = (to: string): void => {
  if (mayLeave()) window.location.hash = to;
};
