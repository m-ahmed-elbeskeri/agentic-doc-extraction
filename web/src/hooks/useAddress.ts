/** The URL as React state: every caller re-renders when it changes (lib/address writes it). */
import { useMemo, useSyncExternalStore } from "react";

import { currentHash, subscribe } from "../lib/address";
import type { Route } from "../lib/routes";
import { readRoute } from "../lib/routes";

/** The URL's params, re-rendering the caller whenever they change: through writeParams, a
 *  link, an edited URL, Back or Forward. The one place components read the URL from, so
 *  a write by one component is seen by every other at once. */
export function useHashParams(): URLSearchParams {
  const hash = useSyncExternalStore(subscribe, currentHash);
  return useMemo(() => new URLSearchParams(hash.split("?")[1] ?? ""), [hash]);
}

/** The whole URL (the hash, query and all), from the same store: what names the page shown
 *  exactly, for state that must start over on any other URL (App's error boundary). */
export function useAddress(): string {
  return useSyncExternalStore(subscribe, currentHash);
}

/** The route (`#/<view>/<arg>?vs=`), read from the same store as useHashParams (every caller
 *  subscribes to the same URL events and snapshot), so the page shown and its params always
 *  come from the same URL and never disagree. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, currentHash);
  return useMemo(() => readRoute(hash), [hash]);
}
