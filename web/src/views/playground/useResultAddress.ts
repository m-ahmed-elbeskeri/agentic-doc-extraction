import { useEffect, useEffectEvent, useRef } from "react";

import { useHashParams } from "../../hooks/useAddress";
import { hashParams, writeParams } from "../../lib/address";
import type { Extraction } from "./useExtraction";

/** The job behind the result shown, in the URL (`#/playground?job=<id>`), which is the
 *  source of truth: a new result writes its job there, and a URL naming another job (a
 *  link, a reload, Back) fetches that job's result (GET /api/jobs/{id} keeps a finished job's
 *  result while the server runs; after a restart it is gone, and the page says so). */
export function useResultAddress(extraction: Extraction) {
  const named = useHashParams().get("job");
  const { resultId, running } = extraction.task;
  // The job this hook last put in the URL: a different one there came from a link (or Back).
  const written = useRef<string | null>(null);
  const write = useEffectEvent((id: string) => {
    // A link opened while a run went on names the result wanted instead: it is fetched next.
    if (named && named !== written.current && named !== id) return;
    written.current = id;
    writeParams({ job: id });
  });
  useEffect(() => {
    if (resultId) write(resultId);
  }, [resultId]);
  // Fetched once nothing runs: a link opened mid-run waits for the run to end. A job is asked for
  // once per result shown, so one the server no longer has is not asked for again and again, but
  // a link back to it after another result is followed.
  const asked = useRef<string | null>(null);
  const follow = useEffectEvent(() => {
    // The URL as it is now: a result written to it in this same commit is newer than `named`.
    const job = hashParams().get("job");
    const ask = `${job}|${extraction.task.resultId}`;
    if (!job || job === extraction.task.resultId || extraction.task.running || ask === asked.current) return;
    asked.current = ask;
    extraction.resume(job);
  });
  useEffect(() => follow(), [named, running]);
}
