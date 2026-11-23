import { useEffect, useRef, useState } from "react";

import { ApiError } from "@/api/client";
import { metaProblem } from "@/api/metaProblem";
import { queries } from "@/api/queries";
import { useApi } from "@/api/useApi";
import { AppProviders } from "@/components/shell/AppProviders";
import { ErrorBoundary } from "@/components/shell/ErrorBoundary";
import { Sidebar } from "@/components/shell/Sidebar";
import { TokenDialog } from "@/components/shell/TokenDialog";
import { Alert } from "@/components/ui/Alert";
import { PageLoading } from "@/components/ui/Feedback";
import { focusPageTitle, useTitleFocus } from "@/hooks/titleFocus";
import { useAddress, useRoute } from "@/hooks/useAddress";
import { useRetry } from "@/hooks/useRetry";
import { cx } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { readStored, writeStored } from "@/lib/storage";
import { STORAGE_KEYS } from "@/lib/storageKeys";

import { CurrentPage } from "./pages";

const SIDEBAR_KEY = STORAGE_KEYS.sidebar;

export function App() {
  const route = useRoute();
  const address = useAddress();
  const { data: meta, error, failure, reload, refreshing } = useApi(queries.meta());
  useRetry(error, refreshing, reload, !(failure instanceof ApiError && failure.status === 401));
  const [sidebarOpen, setSidebarOpen] = useState(() => readStored(SIDEBAR_KEY) !== "closed");
  const setSidebar = (open: boolean) => {
    setSidebarOpen(open);
    writeStored(SIDEBAR_KEY, open ? "open" : "closed");
  };

  // Scroll to the top and focus the title on a new route, not on a change of its params.
  const page = `${route.view}/${route.arg ?? ""}`;
  const titleFocus = useTitleFocus(page);
  const main = useRef<HTMLElement>(null);
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    window.scrollTo(0, 0);
  }, [page]);

  const title = route.unknown !== undefined ? "Page not found" : (ROUTES.find((r) => r.id === route.view)?.label ?? "");

  return (
    <div className={cx("shell", sidebarOpen ? "has-sidebar" : "has-rail")}>
      {/* First in the tab order. Its address is the page's own (a "#main" link would be a route). It sits
          in a small landmark of its own, so all of the page is inside one, as screen readers list them. */}
      <nav className="skip-nav" aria-label="Skip link">
        <a
          className="skip-link"
          href={address}
          onClick={(e) => {
            e.preventDefault();
            focusPageTitle(main.current);
          }}
        >
          Skip to content
        </a>
      </nav>
      <TokenDialog />
      {/* Inside the providers, as its links show which jobs are running. */}
      <AppProviders meta={meta} titleFocus={titleFocus}>
        <Sidebar
          open={sidebarOpen}
          onOpen={setSidebar}
          view={route.unknown === undefined ? route.view : null}
          meta={meta}
        />
        <main className="main" ref={main} tabIndex={-1}>
          {/* Meta held but failing to reload: the page stays, under the problem. */}
          {meta && error && <Alert onRetry={reload}>{metaProblem(failure, error)}</Alert>}
          {!meta && (
            <PageLoading crumb={null} title={title} error={error && metaProblem(failure, error)} onRetry={reload} />
          )}
          {/* A page that throws shows its error here; any other address tries again. */}
          <ErrorBoundary resetKey={address}>{meta && <CurrentPage meta={meta} route={route} />}</ErrorBoundary>
        </main>
      </AppProviders>
    </div>
  );
}
