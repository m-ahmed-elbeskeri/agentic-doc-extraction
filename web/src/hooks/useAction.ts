import { useCallback, useLayoutEffect, useRef, useState } from "react";

export interface Action<A extends unknown[]> {
  /** No-op while under way (a second press or Enter); false when it failed or did not start. */
  run: (...args: A) => Promise<boolean>;
  pending: boolean;
  /** What the last run threw, until the next run or `reset`. */
  failure: unknown;
  reset: () => void;
}

/** `fn` throws to fail; an input check can throw too, to be shown the same way. */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>): Action<A> {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  // A ref: state would only say so after the next render.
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
