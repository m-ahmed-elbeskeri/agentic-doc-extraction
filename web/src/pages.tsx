/** A Record over View, so a page added to lib/routes' ROUTES without one here fails to compile. */
import type { ReactNode } from "react";

import type { Meta } from "./api/types";
import type { Route, View } from "./lib/routes";
import { DatasetsPage } from "./views/datasets";
import { EvaluatePage } from "./views/evaluate";
import { PlaygroundPage } from "./views/playground";
import { RunsPage } from "./views/runs";
import { SettingsPage } from "./views/settings";

export interface PageProps {
  meta: Meta;
  route: Route;
  openRun: (name: string | null) => void;
}

const PAGES: Record<View, (p: PageProps) => ReactNode> = {
  playground: (p) => <PlaygroundPage meta={p.meta} />,
  evaluate: (p) => <EvaluatePage meta={p.meta} onOpenRun={p.openRun} />,
  runs: (p) => <RunsPage name={p.route.arg} />,
  datasets: (p) => <DatasetsPage name={p.route.arg} />,
  settings: (p) => <SettingsPage meta={p.meta} />,
};

/** Its own element, so a render error is thrown inside App's ErrorBoundary, not in App. */
export function CurrentPage(p: PageProps) {
  return PAGES[p.route.view](p);
}
