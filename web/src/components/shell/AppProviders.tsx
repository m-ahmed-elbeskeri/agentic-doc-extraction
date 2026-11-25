/** Everything App provides its pages: the whole-visit session stores (made here, so they outlive the page
 *  that uses them), the server's labels and folders, and title focus. */
import type { ContextType, ReactNode } from "react";
import { useLayoutEffect, useState } from "react";

import type { Meta } from "@/api/types";
import { DEFAULT_FOLDERS } from "@/domain/metaLookups";
import { LabelsProvider } from "@/hooks/LabelsProvider";
import { TitleFocus } from "@/hooks/titleFocus";
import { FoldersProvider } from "@/hooks/useFolders";
import { createEvaluateStore, EvaluateStoreContext } from "@/session/evaluateStore";
import { createJobs, JobsContext } from "@/session/jobs";
import { createPlaygroundStore, PlaygroundStoreContext } from "@/session/playgroundStore";

export function AppProviders({
  meta,
  titleFocus,
  children,
}: {
  meta: Meta | null | undefined; // until it loads: the default labels and folders
  titleFocus: ContextType<typeof TitleFocus>; // App's useTitleFocus
  children: ReactNode;
}) {
  const [jobs] = useState(() => createJobs());
  const [playground] = useState(() => createPlaygroundStore());
  const [evaluate] = useState(() => createEvaluateStore());
  // A layout effect, so the jobs a reload interrupted are resumed before any page's own effects run
  // (passive effects all run after layout effects; children's would otherwise run first, and the
  // Playground would fetch the URL's job instead of following the run in progress).
  useLayoutEffect(() => {
    jobs.resumeFollowed();
    return () => jobs.dispose();
  }, [jobs]);
  return (
    <JobsContext.Provider value={jobs}>
      <PlaygroundStoreContext.Provider value={playground}>
        <EvaluateStoreContext.Provider value={evaluate}>
          <LabelsProvider template={meta?.template}>
            <FoldersProvider value={meta?.folders ?? DEFAULT_FOLDERS}>
              <TitleFocus.Provider value={titleFocus}>{children}</TitleFocus.Provider>
            </FoldersProvider>
          </LabelsProvider>
        </EvaluateStoreContext.Provider>
      </PlaygroundStoreContext.Provider>
    </JobsContext.Provider>
  );
}
