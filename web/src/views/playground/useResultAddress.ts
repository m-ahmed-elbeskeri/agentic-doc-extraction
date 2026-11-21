import { useEffect, useEffectEvent, useRef } from "react";

import type { JobErrorCode } from "../../api/pollJob";
import { useHashParams } from "../../hooks/useAddress";
import { hashParams, writeParams } from "../../lib/address";
import { usePlaygroundStore } from "../../session/playgroundStore";
import type { Seen } from "../../session/resultUrl";
import { mountState, step } from "../../session/resultUrl";
import type { Extraction } from "./useExtraction";

const GONE: JobErrorCode = "job_gone";

/** Keeps the job of the result shown in the URL (`#/playground?job=<id>`), and fetches the
 *  result of a job a link, a reload or Back names there. session/resultUrl decides which. A job
 *  the server no longer has is remembered for the tab and not asked for again: the returned
 *  `goneJob` names it while the URL does. */
export function useResultAddress(extraction: Extraction): { goneJob: string | null } {
  const store = usePlaygroundStore();
  const named = useHashParams().get("job");
  const { resultId, running, errorCode } = extraction.task;
  const mounted = useRef(false);

  const sync = useEffectEvent(() => {
    const now: Seen = {
      // The URL as it is now: a job written to it in this same commit is newer than `named`.
      named: hashParams().get("job"),
      running: extraction.task.running,
      resultId: extraction.task.resultId,
      endedGone: extraction.task.errorCode === GONE,
      gone: store.isGone,
    };
    const from = mounted.current ? store.resultUrl() : mountState(store.resultUrl(), now);
    mounted.current = true;
    const next = step(from ?? mountState(null, now), now);
    store.setResultUrl(next.state);
    if (next.gone) store.markGone(next.gone);
    if (next.write) writeParams({ job: next.write });
    if (next.follow) extraction.resume(next.follow);
  });
  useEffect(() => sync(), [named, running, resultId, errorCode]);

  const goneJob = named && named !== resultId && store.isGone(named) ? named : null;
  return { goneJob };
}
