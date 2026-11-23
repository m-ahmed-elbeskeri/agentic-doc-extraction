/** Test support for the Playground's tests: the page with its App-held stores, and a way to
 *  have the extraction task finish with a result (as a reload resuming its job would). */
import { act } from "@testing-library/react";
import { vi } from "vitest";

import { api } from "@/api/client";
import type { ExtractResponse, JobStatus, Meta } from "@/api/types";
import { hashParams } from "@/lib/address";
import type { Jobs } from "@/session/jobs";
import { JobsContext } from "@/session/jobs";
import type { PlaygroundStore } from "@/session/playgroundStore";
import { PlaygroundStoreContext } from "@/session/playgroundStore";

import { PlaygroundPage } from ".";

export const playgroundPage = (meta: Meta, jobs: Jobs, store: PlaygroundStore) => (
  <JobsContext.Provider value={jobs}>
    <PlaygroundStoreContext.Provider value={store}>
      <PlaygroundPage meta={meta} />
    </PlaygroundStoreContext.Provider>
  </JobsContext.Provider>
);

/** The extraction task ends with `result`, made by job `id`, as a run started from the page shown. */
export async function finishWith(jobs: Jobs, result: ExtractResponse, id = "job-1"): Promise<void> {
  vi.spyOn(api, "followExtractJob").mockResolvedValueOnce(result);
  await act(async () => {
    jobs.extraction.resume({ opts: {}, strategy: "rules", from: hashParams().get("job") }, id);
    await Promise.resolve();
  });
}

/** The server's answer to GET /api/jobs/{id}: done with `result`, or in another state. */
export const jobAnswer = (
  id: string,
  result?: ExtractResponse,
  status: JobStatus["status"] = "done",
): JobStatus<ExtractResponse> => ({
  id,
  status,
  position: null,
  created: 0,
  waited_s: 0,
  elapsed_s: 1,
  error: status === "failed" ? "the OCR engine crashed" : null,
  progress: null,
  stopping: false,
  kind: "extract",
  filename: "a.pdf",
  profile: "offline.yaml",
  result,
});
