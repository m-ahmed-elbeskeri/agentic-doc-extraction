import { useEffect, useState } from "react";

/** Whole seconds since `since` (0 when null), from the start time, not mount, so a page coming back to
 *  a running or resumed job shows its real run time. */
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
