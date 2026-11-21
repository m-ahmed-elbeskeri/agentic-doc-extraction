import { useEffect, useState } from "react";

/** Whole seconds since `since` (a Date.now() time), ticking while it is set; 0 when it is null.
 *  Counted from the start time, not from mounting, so a page that comes back to a running job
 *  shows how long it has really run. A job a reload resumed has its start from the server
 *  (session/jobs.ts sets it on the job's first update), so the count survives the reload too. */
export function useElapsed(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  // Ticks only: before the first tick `now` may predate `since`, which reads as 0 seconds.
  useEffect(() => {
    if (since === null) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [since]);
  return since === null ? 0 : Math.max(0, Math.round((now - since) / 1000));
}
