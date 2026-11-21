import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";

import type { Query } from "./cache";
import { readQuery, refreshKey, subscribeQuery } from "./cache";

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  /** The error itself (an ApiError for a server answer), to tell failures apart by status and code. */
  failure: unknown;
  /** Nothing to show yet for this key. */
  loading: boolean;
  /** Fetching again (a reload or an invalidation), while the previous data is still shown. */
  refreshing: boolean;
  /** Fetch again (after a save, say). The same function for as long as the key is. */
  reload: () => void;
}

export interface ApiOptions {
  /** Load again each time a view shows the key, showing the answer held meanwhile: for what
   *  changes outside the app too (runs made from the command line). */
  refetchOnMount?: boolean;
}

/**
 * Load data for a view, through the shared cache (api/cache). `query` (api/queries) names what
 * to load: every call with the same key shares one request and one answer, which is kept until
 * `invalidate` says it is out of date; null means nothing to load yet. When the key changes, the
 * old key's data is never shown under the new one. A failed reload keeps the data and sets `error`.
 */
export function useApi<T>(query: Query<T> | null, opts: ApiOptions = {}): ApiState<T> {
  const key = query?.key ?? null;
  // A new query object every render; only its key decides when to subscribe again.
  const latest = useRef(query);
  useLayoutEffect(() => {
    latest.current = query;
  });
  const { refetchOnMount = false } = opts;
  const subscribe = useCallback(
    (onChange: () => void) => {
      const current = latest.current;
      return key === null || !current ? () => {} : subscribeQuery(current, onChange, refetchOnMount);
    },
    [key, refetchOnMount],
  );
  const snap = useSyncExternalStore(subscribe, () => readQuery(query));
  const reload = useCallback(() => {
    if (key !== null) refreshKey(key);
  }, [key]);
  return {
    data: snap.data,
    error: snap.error,
    failure: snap.failure,
    loading: key !== null && !snap.settled,
    refreshing: snap.settled && snap.fetching,
    reload,
  };
}

/** A list to show: null while loading, empty when it could not be loaded (the error says why). */
export const listOf = <T>({ data, error }: { data: T[] | null; error: string | null }): T[] | null =>
  data ?? (error ? [] : null);
