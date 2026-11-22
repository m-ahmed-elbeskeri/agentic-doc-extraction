/**
 * The result's job in the URL (`#/playground?job=<id>`). Checked after each render where the URL's
 * job, the running flag or the result held changed. "Linked": the URL names a job other than the
 * one this tab last wrote (`writtenJob`, kept in the session store across a remount or reload).
 *
 *   running   result held vs URL                      action
 *   yes       anything                                none: a run never touches the URL
 *   no        new result, URL not linked              write it; writtenJob = it
 *   no        a result held, URL names no job         write it (the page reopened at #/playground)
 *   no        URL job not held (link, Back, reload)   fetch it, once per (job, result) per mount;
 *                                                     writtenJob = it
 *   no        URL job is the one held                 none
 */
import { useEffect, useEffectEvent, useRef } from "react";

import { useHashParams } from "@/hooks/useAddress";
import { hashParams, writeParams } from "@/lib/address";
import { usePlaygroundStore } from "@/session/playgroundStore";

import type { Extraction } from "./useExtraction";

export function useResultAddress(extraction: Extraction): void {
  const store = usePlaygroundStore();
  const named = useHashParams().get("job");
  const { resultId, running } = extraction.task;
  const asked = useRef<string | null>(null);

  const sync = useEffectEvent(() => {
    if (extraction.task.running) return;
    const id = extraction.task.resultId;
    // The live URL: a job written in this same commit is newer than `named`.
    const job = hashParams().get("job");
    const written = store.writtenJob();
    const linked = job !== null && job !== written;
    // A new result, or a held one the URL has lost (the page reopened at a plain #/playground):
    // the URL names it, so a reload or a copied link keeps it.
    if (id && (job === null || (id !== written && !linked))) {
      store.markWritten(id);
      writeParams({ job: id });
      return;
    }
    const ask = `${job}|${id}`;
    if (job && job !== id && asked.current !== ask) {
      asked.current = ask;
      store.markWritten(job); // the URL now names what is being fetched
      extraction.resume(job);
    }
  });
  useEffect(() => sync(), [named, running, resultId]);
}
