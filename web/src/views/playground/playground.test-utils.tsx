/** Test support for the Playground's tests: the page with its App-held stores, and a way to
 *  have the extraction task finish with a result (as a reload resuming its job would). */
import { act } from "@testing-library/react";
import { vi } from "vitest";

import { api } from "../../api/client";
import type { ExtractResponse, Meta } from "../../api/types";
import type { Jobs } from "../../session/jobs";
import { JobsContext } from "../../session/jobs";
import type { PlaygroundStore } from "../../session/playgroundStore";
import { PlaygroundStoreContext } from "../../session/playgroundStore";
import { Playground } from ".";

export const playgroundPage = (meta: Meta, jobs: Jobs, store: PlaygroundStore) => (
  <JobsContext.Provider value={jobs}>
    <PlaygroundStoreContext.Provider value={store}>
      <Playground meta={meta} />
    </PlaygroundStoreContext.Provider>
  </JobsContext.Provider>
);

/** The extraction task ends with `result`, made by job `id`. */
export async function finishWith(jobs: Jobs, result: ExtractResponse, id = "job-1"): Promise<void> {
  vi.spyOn(api, "followExtractJob").mockResolvedValueOnce(result);
  await act(async () => {
    jobs.extraction.resume({ opts: {}, strategy: "rules" }, id);
    await Promise.resolve();
  });
}
