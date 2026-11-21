import { useEffect, useRef, useState } from "react";

import { ApiError } from "./api/client";
import { metaProblem } from "./api/metaProblem";
import { queries } from "./api/queries";
import { useApi } from "./api/useApi";
import { Alert } from "./components/Alert";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PageLoading } from "./components/feedback";
import { focusPageTitle, TitleFocus, useTitleFocus } from "./components/PageTitle";
import { Sidebar } from "./components/Sidebar";
import { TokenDialog } from "./components/TokenDialog";
import { useAddress, useRoute } from "./hooks/useAddress";
import { FoldersProvider } from "./hooks/useFolders";
import { LabelsProvider } from "./hooks/useLabels";
import { useRetry } from "./hooks/useRetry";
import { DEFAULT_FOLDERS } from "./lib/folders";
import { cx } from "./lib/format";
import { go, href, ROUTES } from "./lib/routes";
import { readStored, writeStored } from "./lib/storage";
import { STORAGE_KEYS } from "./lib/storageKeys";
import { CurrentPage } from "./pages";
import { createJobs, JobsContext } from "./session/jobs";
import { createPlaygroundStore, PlaygroundStoreContext } from "./session/playgroundStore";

const SIDEBAR_KEY = STORAGE_KEYS.sidebar;

export function App() {
  const route = useRoute();
  const address = useAddress();
  const { data: meta, error, failure, reload, refreshing } = useApi(queries.meta());
  useRetry(error, refreshing, reload, !(failure instanceof ApiError && failure.status === 401));
  // Held here, not in a page, so a run (and the Playground's state) survives leaving the page.
  const [jobs] = useState(() => createJobs());
  const [playground] = useState(() => createPlaygroundStore());
  useEffect(() => {
    jobs.resumeFollowed();
    return () => jobs.dispose();
  }, [jobs]);
  const [sidebarOpen, setSidebarOpen] = useState(() => readStored(SIDEBAR_KEY) !== "closed");
  const setSidebar = (open: boolean) => {
    setSidebarOpen(open);
    writeStored(SIDEBAR_KEY, open ? "open" : "closed");
  };

  // A new page (not a change of its params) opens at the top, its title focused.
  const page = `${route.view}/${route.arg ?? ""}`;
  const titleFocus = useTitleFocus(page);
  const main = useRef<HTMLElement>(null);
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    window.scrollTo(0, 0);
  }, [page]);

  const openRun = (name: string | null) => go(name ? href.run(name) : href.runs());
  const title = ROUTES.find((r) => r.id === route.view)?.label ?? "";

  return (
    <div className={cx("shell", sidebarOpen ? "has-sidebar" : "has-rail")}>
      {/* First in the tab order. The address stays as it is (a "#main" link would be a route). */}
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
      <TokenDialog />
      <Sidebar open={sidebarOpen} onOpen={setSidebar} view={route.view} meta={meta} />
      <JobsContext.Provider value={jobs}>
        <PlaygroundStoreContext.Provider value={playground}>
          <LabelsProvider template={meta?.template}>
            <FoldersProvider value={meta?.folders ?? DEFAULT_FOLDERS}>
              <TitleFocus.Provider value={titleFocus}>
                <main className="main" ref={main} tabIndex={-1}>
                  {/* Meta held but failing to reload: the page stays, under the problem. */}
                  {meta && error && <Alert onRetry={reload}>{metaProblem(failure, error)}</Alert>}
                  {!meta && (
                    <PageLoading
                      crumb={null}
                      title={title}
                      error={error && metaProblem(failure, error)}
                      onRetry={reload}
                    />
                  )}
                  {/* A page that throws shows its error here; any other address tries again. */}
                  <ErrorBoundary resetKey={address}>
                    {meta && <CurrentPage meta={meta} route={route} openRun={openRun} />}
                  </ErrorBoundary>
                </main>
              </TitleFocus.Provider>
            </FoldersProvider>
          </LabelsProvider>
        </PlaygroundStoreContext.Provider>
      </JobsContext.Provider>
    </div>
  );
}
