/** Keeps the result's job in the URL (`#/playground?job=<id>`): a running job leaves it alone; a new result
 *  is written unless a link named another job meanwhile; a URL job whose result is not held is fetched once
 *  per (job, result held) per mount. "A link": a URL job other than `writtenJob` (session store). */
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
