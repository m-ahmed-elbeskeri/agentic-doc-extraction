/** API responses by query key, shared by every useApi call: one request per key, kept until invalidated. */
import { messageOf } from "@/lib/errors";
import { onResetModuleState } from "@/lib/moduleState";

import { ApiError } from "./http";

export interface Query<T> {
  readonly key: string;
  /** Aborted once no view shows the key, or a newer request replaces it. */
  readonly load: (signal: AbortSignal) => Promise<T>;
}

/** One key's state. Never changed in place: useSyncExternalStore notices a change by a new object. */
export interface Snapshot<T = unknown> {
  data: T | null;
  failure: unknown;
  error: string | null; // the failure in words
  settled: boolean; // an answer (data or failure) has arrived
  fetching: boolean;
}

interface Entry {
  snap: Snapshot;
  load: (signal: AbortSignal) => Promise<unknown>; // any subscriber's will do: the key fixes the request
  inFlight: AbortController | null;
  listeners: Set<() => void>;
  requestNumber: number; // counts the requests made for the key; an answer to an older one is dropped
  stale: boolean; // load again when next shown
  gone: boolean; // deleted on the server (forget): dropped when its last view leaves, never shown again
}

export const IDLE: Snapshot<never> = { data: null, failure: null, error: null, settled: false, fetching: false };

/** How many keys no view shows are kept; the one shown longest ago is dropped first. */
export const MAX_UNWATCHED = 50;

// Ordered by when each key lost its last view.
const entries = new Map<string, Entry>();

const set = (entry: Entry, patch: Partial<Snapshot>) => {
  entry.snap = { ...entry.snap, ...patch };
  for (const listener of [...entry.listeners]) listener();
};

/** Also clears `fetching` (else nothing would ever load the key again), telling the views unless
 *  `quiet` (the caller sets the snapshot right after). */
function dropRequest(entry: Entry, quiet = false): void {
  entry.requestNumber++;
  const had = entry.inFlight;
  entry.inFlight = null;
  had?.abort();
  if (!had) return;
  if (quiet) entry.snap = { ...entry.snap, fetching: false };
  else set(entry, { fetching: false });
}

function fetchNow(key: string, entry: Entry): void {
  const load = entry.load;
  dropRequest(entry, true);
  const thisRequest = entry.requestNumber;
  const controller = new AbortController();
  entry.inFlight = controller;
  entry.stale = false;
  set(entry, { fetching: true });
  // A slow, older request never overwrites a newer answer.
  const latest = () => entries.get(key) === entry && entry.requestNumber === thisRequest;
  const done = () => {
    if (entry.inFlight === controller) entry.inFlight = null;
  };
  new Promise((resolve) => resolve(load(controller.signal))).then(
    (data) => {
      if (!latest()) return;
      done();
      set(entry, { data, failure: null, error: null, settled: true, fetching: false });
    },
    (failure: unknown) => {
      if (!latest()) return;
      done();
      // Keep the data shown; mark stale so the next view retries. A 404 is the server's answer, not a
      // hiccup: it is kept, so a view coming back says so again without asking (its Try again still asks).
      entry.stale = !(failure instanceof ApiError && failure.status === 404);
      set(entry, { failure, error: messageOf(failure), settled: true, fetching: false });
    },
  );
}

export function readQuery<T>(query: Query<T> | null): Snapshot<T> {
  const snap = query ? entries.get(query.key)?.snap : undefined;
  // The cast is safe: only this key's load fills the entry, and every load for a key answers the same type.
  return (snap as Snapshot<T> | undefined) ?? IDLE;
}

/** Starts showing a key: loads it unless a current answer is held or a request is on its way. With
 *  `refetch`, what is held is shown and loaded again. */
export function subscribeQuery<T>(query: Query<T>, listener: () => void, refetch = false): () => void {
  const { key } = query;
  let entry = entries.get(key);
  // A deleted key starts afresh: its old data must never reach a new view.
  if (!entry || entry.gone) {
    entry = {
      snap: IDLE,
      load: query.load,
      listeners: new Set(),
      requestNumber: 0,
      stale: false,
      gone: false,
      inFlight: null,
    };
    entries.set(key, entry);
  }
  entry.load = query.load;
  entry.listeners.add(listener);
  if (!entry.snap.fetching && (!entry.snap.settled || entry.stale || refetch)) fetchNow(key, entry);
  const subscribed = entry;
  return () => {
    subscribed.listeners.delete(listener);
    if (!subscribed.listeners.size && entries.get(key) === subscribed) unwatched(key, subscribed);
  };
}

/** A key's last view has gone. Its request is aborted, unless a view takes the key again in the same
 *  task (one page handing over to the next); keys past MAX_UNWATCHED are dropped. */
const pendingDrops = new Set<ReturnType<typeof setTimeout>>();
function unwatched(key: string, entry: Entry): void {
  if (entry.gone) {
    dropRequest(entry);
    entries.delete(key);
    return;
  }
  const timer = setTimeout(() => {
    pendingDrops.delete(timer);
    if (entry.listeners.size || !entry.inFlight) return;
    dropRequest(entry);
    entry.stale = true;
  }, 0);
  pendingDrops.add(timer);
  entries.delete(key);
  entries.set(key, entry);
  let idle = 0;
  for (const e of entries.values()) if (!e.listeners.size) idle++;
  for (const [k, e] of entries) {
    if (idle <= MAX_UNWATCHED) break;
    if (e.listeners.size) continue;
    entries.delete(k);
    idle--;
  }
}

/** Loads a key again now, showing the old answer until the new one arrives. */
export function refreshKey(key: string): void {
  const entry = entries.get(key);
  if (entry) fetchNow(key, entry);
}

export function writeQuery<T>(query: Query<T>, data: T): void {
  const entry = entries.get(query.key);
  if (!entry) return; // nothing shows it: it loads when next shown
  dropRequest(entry, true);
  entry.stale = false;
  entry.gone = false; // the server has it again
  set(entry, { data, failure: null, error: null, settled: true, fetching: false });
}

/** `key` is `prefix` or under it. Segments are encoded (keyOf), so ":" always separates two. */
const covers = (prefix: string, key: string) => key === prefix || key.startsWith(`${prefix}:`);

/** Marks every key under `prefix` out of date: those on screen load again now, the others when next shown. */
export function invalidate(prefix: string): void {
  for (const [key, entry] of entries) if (covers(prefix, key)) markStale(key, entry);
}

/** Drops keys under `prefix` without reloading: the resource was deleted, a reload would 404. A key
 *  still shown keeps its data for the page that is leaving, then goes with its last view (`gone`). */
export function forget(prefix: string): void {
  for (const [key, entry] of entries) {
    if (!covers(prefix, key)) continue;
    dropRequest(entry);
    if (entry.listeners.size) entry.gone = true;
    else entries.delete(key);
  }
}

/** `except`: keys just written with the server's new answer (writeQuery), not worth a reload. */
export function invalidateAll({ except = [] }: { except?: string[] } = {}): void {
  for (const [key, entry] of entries) if (!except.includes(key)) markStale(key, entry);
}

function markStale(key: string, entry: Entry): void {
  if (entry.gone) return; // a reload would only 404 under the leaving page
  if (entry.listeners.size) fetchNow(key, entry);
  else entry.stale = true;
}

onResetModuleState(() => clearApiCache());

export function clearApiCache(): void {
  for (const timer of pendingDrops) clearTimeout(timer);
  pendingDrops.clear();
  for (const entry of entries.values()) dropRequest(entry);
  entries.clear();
}
