import { useMemo, useSyncExternalStore } from "react";

import { currentHash, subscribe } from "@/lib/address";
import type { Route } from "@/lib/routes";
import { readRoute } from "@/lib/routes";

/** The one place components read the URL from, so one component's write is seen by all at once. */
export function useHashParams(): URLSearchParams {
  const hash = useSyncExternalStore(subscribe, currentHash);
  return useMemo(() => new URLSearchParams(hash.split("?")[1] ?? ""), [hash]);
}

/** The whole hash, for state that must reset on any other URL (App's error boundary). */
export function useAddress(): string {
  return useSyncExternalStore(subscribe, currentHash);
}

/** Same store as useHashParams, so the route and its params never disagree. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, currentHash);
  return useMemo(() => readRoute(hash), [hash]);
}
