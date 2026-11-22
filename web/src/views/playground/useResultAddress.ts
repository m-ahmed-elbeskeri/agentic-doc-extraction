/**
 * The job behind the Playground's result, kept in the URL (`#/playground?job=<id>`).
 *
 *   1. A run in progress never touches the URL (it keeps naming the previous result).
 *   2. A new result is written to the URL, unless a link put another job there meanwhile.
 *   3. A URL job whose result is not held is fetched: a link, Back, or a reload. It is asked
 *      for once per (job, result held) on each mount, so a job the server no longer has fails
 *      once with its message instead of being asked for in a loop.
 *
 * "A link" is a URL job other than the one this tab last wrote (`writtenJob`, kept in the
 * session store so a remount or a reload still knows it).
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
    if (id && id !== written && !linked) {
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
