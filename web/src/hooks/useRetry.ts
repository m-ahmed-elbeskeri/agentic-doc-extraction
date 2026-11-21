import { useEffect, useState } from "react";

/** Call `retry` while `error` stands: after 1, 2, 4 ... seconds, at most 30, the wait growing until
 *  a success. Not while a retry is on its way (`refreshing`), nor when `auto` is off (a refused
 *  token: each try would ask for it again). */
export function useRetry(error: string | null, refreshing: boolean, retry: () => void, auto: boolean): void {
  const [attempt, setAttempt] = useState(0);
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
