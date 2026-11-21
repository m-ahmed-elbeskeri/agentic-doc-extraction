/** The API's responses by query key, shared by every useApi call: one request per key at a time,
 *  kept until invalidated. Plain TypeScript, so it is tested without React. */
import { messageOf } from "../lib/format";

/** A request and its cache key, which encodes every argument (api/queries builds them). */
export interface Query<T> {
  readonly key: string;
  /** The request. `signal` aborts it once no view shows the key, or a newer request replaces it. */
  readonly load: (signal: AbortSignal) => Promise<T>;
}

/** What one key holds. Replaced on every change, never mutated: useSyncExternalStore compares it. */
export interface Snapshot<T = unknown> {
  data: T | null;
  /** The last load's failure (an ApiError for a server answer), null once one succeeds. */
  failure: unknown;
  error: string | null; // the failure in words
  settled: boolean; // an answer (data or failure) has arrived
  fetching: boolean;
}

interface Entry {
  snap: Snapshot;
  load: (signal: AbortSignal) => Promise<unknown>; // the latest subscriber's; any will do, since the key fixes the request
  inFlight: AbortController | null; // the latest request, while it is on its way
  listeners: Set<() => void>;
  round: number; // the latest request: an older one's answer is dropped
  stale: boolean; // load again when next shown
}

export const IDLE: Snapshot<never> = { data: null, failure: null, error: null, settled: false, fetching: false };

/** Keys no view shows are kept for coming back to, up to this many: the least recently shown go. */
export const MAX_UNWATCHED = 50;

// In order of when each key was last left by its last view, so the oldest unwatched come first.
const entries = new Map<string, Entry>();

const set = (entry: Entry, patch: Partial<Snapshot>) => {
  entry.snap = { ...entry.snap, ...patch };
  for (const listener of [...entry.listeners]) listener();
};

/** Drop the request on its way, if any: its answer, when it comes, is ignored, and the key is
 *  no longer fetching (or nothing would load it again: a key that is fetching is left alone). */
function dropRequest(entry: Entry): void {
  entry.round++;
  if (entry.inFlight) entry.snap = { ...entry.snap, fetching: false };
  entry.inFlight?.abort();
  entry.inFlight = null;
}

function fetchNow(key: string, entry: Entry): void {
  const load = entry.load;
  dropRequest(entry); // an older request still on its way is replaced, and stops
  const round = entry.round;
  const controller = new AbortController();
  entry.inFlight = controller;
  entry.stale = false;
  set(entry, { fetching: true });
  // Only the latest request for a key still held answers: a slow, older one never overwrites it.
  const latest = () => entries.get(key) === entry && entry.round === round;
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
      // The data already shown stays: a failed refresh says so without emptying the page. Marked
      // stale, so the next view to show this key tries again.
      entry.stale = true;
      set(entry, { failure, error: messageOf(failure), settled: true, fetching: false });
    },
  );
}

/** The query's current snapshot; IDLE for one never loaded, or none. */
export function readQuery<T>(query: Query<T> | null): Snapshot<T> {
  const snap = query ? entries.get(query.key)?.snap : undefined;
  // Only this key's loads ever filled it, and they all answer a T (see Query).
  return (snap as Snapshot<T> | undefined) ?? IDLE;
}

/** Show `query` to `listener`, loading it unless it is held, fresh, or already on its way. With
 *  `refetch`, an answer already held is shown and loaded again behind it. */
export function subscribeQuery<T>(query: Query<T>, listener: () => void, refetch = false): () => void {
  const { key } = query;
  let entry = entries.get(key);
  if (!entry) {
    entry = { snap: IDLE, load: query.load, listeners: new Set(), round: 0, stale: false, inFlight: null };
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

/** A key's last view has gone: it moves to the end of the queue, and the oldest unwatched keys
 *  past MAX_UNWATCHED are dropped (a dropped key loads afresh when next shown). A request still on
 *  its way is aborted, unless a view shows the key again straight away (one page handing it to the
 *  next in the same render): it is marked stale, so the next view to show the key loads it. */
function unwatched(key: string, entry: Entry): void {
  setTimeout(() => {
    if (entry.listeners.size || !entry.inFlight) return;
    dropRequest(entry);
    entry.stale = true;
  }, 0);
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

/** Load `key` again now, keeping what it shows until the answer arrives (a view's reload). */
export function refreshKey(key: string): void {
  const entry = entries.get(key);
  if (entry) fetchNow(key, entry);
}

/** Hold `data` as the query's answer, as if just loaded: for a change whose response is the new
 *  state (a saved setting). A request already on its way is dropped. */
export function writeQuery<T>(query: Query<T>, data: T): void {
  const entry = entries.get(query.key);
  if (!entry) return; // nothing shows it: it loads when next shown
  dropRequest(entry);
  entry.stale = false;
  set(entry, { data, failure: null, error: null, settled: true, fetching: false });
}

/** `key` is `prefix`, or a key under it ("dataset" covers "dataset:a.yaml:case:x"). Segments are
 *  encoded (api/queries keyOf), so a ":" always separates two of them. */
const covers = (prefix: string, key: string) => key === prefix || key.startsWith(`${prefix}:`);

/** After a change on the server: every key under `prefix` is out of date. Keys on screen load
 *  again at once, still showing their old answer until the new one arrives; the rest load when
 *  next shown. */
export function invalidate(prefix: string): void {
  for (const [key, entry] of entries) if (covers(prefix, key)) markStale(key, entry);
}

/** After something was deleted on the server: every key under `prefix` is gone, not reloaded.
 *  One still on screen (the page that deleted it, until it is left) keeps its answer; a key shown
 *  again later loads afresh. */
export function forget(prefix: string): void {
  for (const [key, entry] of entries) {
    if (!covers(prefix, key)) continue;
    dropRequest(entry);
    if (entry.listeners.size) entry.stale = true;
    else entries.delete(key);
  }
}

/** Every key: after a change that can touch anything the server answers (its environment). */
export function invalidateAll(): void {
  for (const [key, entry] of entries) markStale(key, entry);
}

function markStale(key: string, entry: Entry): void {
  if (entry.listeners.size) fetchNow(key, entry);
  else entry.stale = true;
}

/** Forget everything (between tests, so one test's answers never reach the next). */
export function clearApiCache(): void {
  for (const entry of entries.values()) dropRequest(entry);
  entries.clear();
}
