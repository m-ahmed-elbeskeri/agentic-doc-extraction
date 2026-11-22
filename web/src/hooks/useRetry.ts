import { useEffect, useState } from "react";

/** Retries after 1, 2, 4 ... 30 s while `error` stands. Not while `refreshing`, nor when `auto` is off
 *  (a refused token: each try would prompt again). */
export function useRetry(error: string | null, refreshing: boolean, retry: () => void, auto: boolean): void {
  const [attempt, setAttempt] = useState(0);
  // Once a load succeeds, the backoff restarts from 1 s. The count is reset during render
  // (adjusting state when a prop changes; see RunsTable), since an effect would first render the
  // old count.
  const [failedBefore, setFailedBefore] = useState(error !== null);
  if ((error !== null) !== failedBefore) {
    setFailedBefore(error !== null);
    if (error === null) setAttempt(0);
  }
  useEffect(() => {
    if (error === null || refreshing || !auto) return;
    const timer = setTimeout(
      () => {
        setAttempt((n) => n + 1);
        retry();
      },
      Math.min(1000 * 2 ** attempt, 30_000),
    );
    return () => clearTimeout(timer);
  }, [error, refreshing, attempt, retry, auto]);
}
