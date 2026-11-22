/**
 * The result's job in the URL (`#/playground?job=<id>`). Checked after each render where the URL's
 * job, the running flag, the result held or the last failure changed. "Linked": the URL names a job
 * other than the one this tab last wrote (`writtenJob`, kept for the tab) and not one known gone.
 *
 *   running   result held vs URL                        action
 *   yes       anything                                  none: a run never touches the URL
 *   no        URL job is the one held                   none; it becomes writtenJob (a link adopted)
 *   no        a result held, URL names no job           write it (the page reopened at #/playground)
 *   no        new result, URL not linked                write it; writtenJob = it
 *   no        URL job not held (link, Back, reload)     fetch it, once per (job, result) per mount,
 *                                                       unless it is known gone; the URL is kept
 *   no        that fetch failed with job_gone           remember it gone (for the tab), URL kept
 */
import { useEffect, useEffectEvent, useRef } from "react";

import { useHashParams } from "@/hooks/useAddress";
import { hashParams, writeParams } from "@/lib/address";
import { usePlaygroundStore } from "@/session/playgroundStore";

import type { Extraction } from "./useExtraction";

export function useResultAddress(extraction: Extraction): { goneJob: string | null } {
  const store = usePlaygroundStore();
  const named = useHashParams().get("job");
  const { resultId, running, errorCode } = extraction.task;
  const asked = useRef<string | null>(null);

  const sync = useEffectEvent(() => {
    if (extraction.task.running) return;
    const id = extraction.task.resultId;
    // The live URL: a job written in this same commit is newer than `named`.
    const job = hashParams().get("job");
    const ask = `${job}|${id}`;
    if (job && job !== id && asked.current === ask && extraction.task.errorCode === "job_gone") store.markGone(job);
    if (id && id === job && store.writtenJob() !== id) store.markWritten(id); // a link's result, adopted
    const written = store.writtenJob();
    const gone = job !== null && store.isGone(job);
    const linked = job !== null && job !== written && !gone;
    // A new result, or a held one the URL has lost (the page reopened at a plain #/playground):
    // the URL names it, so a reload or a copied link keeps it.
    if (id && (job === null || (id !== written && !linked))) {
      store.markWritten(id);
      writeParams({ job: id });
      return;
    }
    if (job && job !== id && !gone && asked.current !== ask) {
      asked.current = ask;
      extraction.resume(job);
    }
  });
  useEffect(() => sync(), [named, running, resultId, errorCode]);
  return { goneJob: named && named !== resultId && store.isGone(named) ? named : null };
}
