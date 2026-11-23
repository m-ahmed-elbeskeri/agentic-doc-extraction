import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** How a run ended: done, failed (see `failure`), or not started because one was under way. */
export type ActionOutcome = "done" | "failed" | "busy";

export interface Action<A extends unknown[]> {
  /** Does nothing while a run is under way (a second press, or Enter), and says so ("busy"). */
  run: (...args: A) => Promise<ActionOutcome>;
  pending: boolean;
  /** What the last run threw, until the next run or `reset`. */
  failure: unknown;
  reset: () => void;
}

/** `fn` throws to fail; an input check can throw too, to be shown the same way. */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>): Action<A> {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  // A second click in the same render must see the first one's run as started. State would show
  // that only after a re-render, so this flag is a ref, set synchronously.
  const busy = useRef(false);
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  const run = useCallback(async (...args: A): Promise<ActionOutcome> => {
    if (busy.current) return "busy";
    busy.current = true;
    setPending(true);
    setFailure(null);
    try {
      await latest.current(...args);
      return "done";
    } catch (e) {
      setFailure(e ?? new Error("failed"));
      return "failed";
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);
  const reset = useCallback(() => setFailure(null), []);
  return { run, pending, failure, reset };
}
