/** One thing a control does that takes a while and may fail (save, delete): whether it is
 *  under way, and what it last failed with. */
import { useCallback, useLayoutEffect, useRef, useState } from "react";

export interface Action<A extends unknown[]> {
  /** Do it, unless it is already under way (a second press, or Enter, while it saves): true
   *  once it has finished, false when it failed (see `failure`) or was not started. */
  run: (...args: A) => Promise<boolean>;
  pending: boolean;
  /** What the last run threw, until the next run starts or `reset`; null when it did not. */
  failure: unknown;
  reset: () => void;
}

/** `fn` as an action: it does the work and what follows it (navigate, invalidate), and throws
 *  to fail (a check of the input can throw too, to be shown the same way). */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>): Action<A> {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  // Under way, as of now: state would only say so until the next render.
  const busy = useRef(false);
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  const run = useCallback(async (...args: A) => {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setFailure(null);
    try {
      await latest.current(...args);
      return true;
    } catch (e) {
      setFailure(e ?? new Error("failed"));
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);
  const reset = useCallback(() => setFailure(null), []);
  return { run, pending, failure, reset };
}
