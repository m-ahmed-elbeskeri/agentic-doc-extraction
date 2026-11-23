/**
 * The result's job in the URL (`#/playground?job=<id>`). Checked after each render where the URL's
 * job, the running flag, the result held or the last failure changed; `decide` (resultAddress.ts)
 * makes the choice, this hook applies it. "Linked": the URL names a job other than the one this tab
 * last wrote (`writtenJob`, kept for the page load) and not one known gone. Rules, in the order checked:
 *
 *   running   result held vs URL                        action
 *   yes       anything                                  none: a run never touches the URL
 *   no        URL job not held, and this mount's fetch  remember it gone (for the tab), URL kept;
 *             of it (for this result) failed job_gone   then the rules below, with it gone
 *   no        URL job is the one held                   none; it becomes writtenJob (a link adopted)
 *   no        a result held, URL names no job           write it; writtenJob = it (the page reopened
 *                                                       at a plain #/playground)
 *   no        new result (not writtenJob), URL not      write it; writtenJob = it (a Back to an older
 *             linked                                    job this tab wrote does not win over it)
 *   no        URL job not held (link, Back, reload)     fetch it, once per (job, result) per mount,
 *                                                       unless it is known gone; the URL is kept
 *
 * Why `writtenJob` is kept (in memory, for the page load): it is how the page tells the user's own
 * URL change (a link, Back) from the URL this page wrote before a newer result came, so that a run
 * ending while the page is away wins over the older URL but not over a link opened meanwhile.
 * resultAddress.ts names the tests that need each thing kept.
 */
import { useEffect, useEffectEvent, useRef } from "react";

import { useHashParams } from "@/hooks/useAddress";
import { hashParams, writeParams } from "@/lib/address";
import { usePlaygroundStore } from "@/session/playgroundStore";

import { askKey, decide } from "./resultAddress";
import type { Extraction } from "./useExtraction";

export function useResultAddress(extraction: Extraction): { goneJob: string | null } {
  const store = usePlaygroundStore();
  const named = useHashParams().get("job");
  const { resultId, running, errorCode } = extraction.task;
  const asked = useRef<string | null>(null);

  const sync = useEffectEvent(() => {
    const { task } = extraction;
    // The live URL: a job written in this same commit is newer than `named`.
    const urlJob = hashParams().get("job");
    const action = decide({
      running: task.running,
      urlJob,
      heldId: task.resultId,
      written: store.writtenJob(),
      gone: urlJob !== null && store.isGone(urlJob),
      asked: asked.current,
      errorCode: task.errorCode,
    });
    if (action.markGone) store.markGone(action.markGone);
    if (action.markWritten) store.markWritten(action.markWritten);
    if (action.write) writeParams({ job: action.write });
    if (action.fetch) {
      asked.current = askKey(action.fetch, task.resultId);
      extraction.resume(action.fetch);
    }
  });
  useEffect(() => sync(), [named, running, resultId, errorCode]);
  return { goneJob: named && named !== resultId && store.isGone(named) ? named : null };
}
