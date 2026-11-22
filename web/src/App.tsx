import { useEffect, useRef, useState } from "react";

import { ApiError } from "./api/client";
import { metaProblem } from "./api/metaProblem";
import { queries } from "./api/queries";
import { useApi } from "./api/useApi";
import { Alert } from "./components/Alert";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PageLoading } from "./components/feedback";
import { Sidebar } from "./components/Sidebar";
import { focusPageTitle, TitleFocus, useTitleFocus } from "./components/titleFocus";
import { TokenDialog } from "./components/TokenDialog";
import { LabelsProvider } from "./hooks/LabelsProvider";
import { useAddress, useRoute } from "./hooks/useAddress";
import { FoldersProvider } from "./hooks/useFolders";
import { useRetry } from "./hooks/useRetry";
import { DEFAULT_FOLDERS } from "./lib/folders";
import { cx } from "./lib/format";
import { ROUTES } from "./lib/routes";
import { readStored, writeStored } from "./lib/storage";
import { STORAGE_KEYS } from "./lib/storageKeys";
import { CurrentPage } from "./pages";
import { createEvaluateStore, EvaluateStoreContext } from "./session/evaluateStore";
import { createJobs, JobsContext } from "./session/jobs";
import { createPlaygroundStore, PlaygroundStoreContext } from "./session/playgroundStore";

const SIDEBAR_KEY = STORAGE_KEYS.sidebar;

export function App() {
  const route = useRoute();
  const address = useAddress();
  const { data: meta, error, failure, reload, refreshing } = useApi(queries.meta());
  useRetry(error, refreshing, reload, !(failure instanceof ApiError && failure.status === 401));
  // App-level, so they outlive the page that uses them.
  const [jobs] = useState(() => createJobs());
  const [playground] = useState(() => createPlaygroundStore());
  const [evaluate] = useState(() => createEvaluateStore());
  useEffect(() => {
    jobs.resumeFollowed();
    return () => jobs.dispose();
  }, [jobs]);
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
          <EvaluateStoreContext.Provider value={evaluate}>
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
                      {meta && <CurrentPage meta={meta} route={route} />}
                    </ErrorBoundary>
                  </main>
                </TitleFocus.Provider>
              </FoldersProvider>
            </LabelsProvider>
          </EvaluateStoreContext.Provider>
        </PlaygroundStoreContext.Provider>
      </JobsContext.Provider>
    </div>
  );
}
