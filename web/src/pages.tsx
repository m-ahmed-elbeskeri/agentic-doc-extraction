/** What each page in lib/routes' ROUTES renders: a Record over View, so a page added there
 *  without one here fails to compile. */
import type { ReactNode } from "react";

import type { Meta } from "./api/types";
import type { Route, View } from "./lib/routes";
import { DatasetsPage } from "./views/datasets";
import { Evaluate } from "./views/evaluate";
import { Playground } from "./views/playground";
import { Runs } from "./views/runs";
import { Settings } from "./views/settings";

/** What App hands every page. */
export interface PageProps {
  meta: Meta;
  route: Route;
  openRun: (name: string | null) => void;
}

const PAGES: Record<View, (p: PageProps) => ReactNode> = {
  playground: (p) => <Playground meta={p.meta} />,
  evaluate: (p) => <Evaluate meta={p.meta} onOpenRun={p.openRun} />,
  runs: (p) => <Runs name={p.route.arg} />,
  datasets: (p) => <DatasetsPage name={p.route.arg} />,
  settings: (p) => <Settings meta={p.meta} />,
};

/** The page for the route, as an element of its own: anything it throws while drawing is thrown
 *  inside App's ErrorBoundary, not in App. */
export function CurrentPage(p: PageProps) {
  return PAGES[p.route.view](p);
}
