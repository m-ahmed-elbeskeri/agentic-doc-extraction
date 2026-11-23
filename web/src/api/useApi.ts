import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";

import type { Query } from "./cache";
import { readQuery, refreshKey, subscribeQuery } from "./cache";

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  /** An ApiError for a server answer: tell failures apart by status and code. */
  failure: unknown;
  /** Nothing to show yet for this key. */
  loading: boolean;
  /** Fetching again while the previous data is still shown. */
  refreshing: boolean;
  /** The data and failure may be out of date: nothing has answered yet, or a newer request is on its
   *  way. Show `data` regardless, but decide nothing on it (start no work, take no branch) while
   *  this is true: the answer on its way may say otherwise. */
  stale: boolean;
  /** Stable for as long as the key is. */
  reload: () => void;
}

export interface ApiOptions {
  /** Reload each time a view shows the key, for data that changes outside the app (CLI runs). */
  refetchOnMount?: boolean;
}

/** Calls with one key share a request and answer until invalidated; a null query loads nothing. A new
 *  key never shows the old key's data; a failed reload keeps the data and sets `error`. */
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
    stale: key !== null && (!snap.settled || snap.fetching),
    reload,
  };
}

/** A list for a picker or a lookup: null while it loads, and empty when it could not be loaded (the
 *  error says why). Not for a page's own list: an empty list there would claim there is nothing. */
export const listOf = <T>({ data, error }: { data: T[] | null; error: string | null }): T[] | null =>
  data ?? (error ? [] : null);
