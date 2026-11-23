/** A Record over View, so a page added to lib/routes' ROUTES without one here fails to compile. */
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

/** Its own element, so a render error is thrown inside App's ErrorBoundary, not in App. */
export function CurrentPage(p: PageProps) {
  if (p.route.unknown !== undefined) return <NotFound unknown={p.route.unknown} />;
  return PAGES[p.route.view](p);
}
