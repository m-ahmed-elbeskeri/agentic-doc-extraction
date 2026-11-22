/** Everything App provides its pages: the whole-visit session stores (made here, so they outlive the page
 *  that uses them), the server's labels and folders, and title focus. */
import type { ContextType, ReactNode } from "react";
import { useEffect, useState } from "react";

import type { Meta } from "@/api/types";
import { LabelsProvider } from "@/hooks/LabelsProvider";
import { FoldersProvider } from "@/hooks/useFolders";
import { DEFAULT_FOLDERS } from "@/lib/folders";
import { createEvaluateStore, EvaluateStoreContext } from "@/session/evaluateStore";
import { createJobs, JobsContext } from "@/session/jobs";
import { createPlaygroundStore, PlaygroundStoreContext } from "@/session/playgroundStore";

import { TitleFocus } from "./titleFocus";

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
  useEffect(() => {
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
