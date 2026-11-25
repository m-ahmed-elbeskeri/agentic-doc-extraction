/** Which page each route draws. PAGES is keyed by every View, so a page added to ROUTES (lib/routes)
 *  without an entry here is a type error rather than a blank page. */
import type { ReactNode } from "react";

import type { Meta } from "@/api/types";
import { PageHead } from "@/components/ui/PageHead";
import type { Route, View } from "@/lib/routes";
import { pageHref, ROUTES } from "@/lib/routes";
import { DatasetsPage } from "@/views/datasets";
import { EvaluatePage } from "@/views/evaluate";
import { PlaygroundPage } from "@/views/playground";
import { RunsPage } from "@/views/runs";
import { SettingsPage } from "@/views/settings";

export interface PageProps {
  meta: Meta;
  route: Route;
}

const PAGES: Record<View, (p: PageProps) => ReactNode> = {
  playground: (p) => <PlaygroundPage meta={p.meta} />,
  evaluate: (p) => <EvaluatePage meta={p.meta} />,
  runs: (p) => <RunsPage name={p.route.arg} />,
  datasets: (p) => <DatasetsPage name={p.route.arg} />,
  settings: (p) => <SettingsPage meta={p.meta} />,
};

/** An address naming no page: said so, with the way to each page, rather than another page shown
 *  silently in its place. */
function NotFound({ unknown }: { unknown: string }) {
  return (
    <div className="view">
      <PageHead title="Page not found" intro={`The app has no page called "${unknown}".`} />
      <ul>
        {ROUTES.map((r) => (
          <li key={r.id}>
            <a href={pageHref(r.id)}>{r.label}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The page for the route. It is a component of its own so that an error while drawing a page is
 *  thrown inside App's ErrorBoundary, which can show it, rather than in App itself. */
export function CurrentPage(p: PageProps) {
  if (p.route.unknown !== undefined) return <NotFound unknown={p.route.unknown} />;
  return PAGES[p.route.view](p);
}
