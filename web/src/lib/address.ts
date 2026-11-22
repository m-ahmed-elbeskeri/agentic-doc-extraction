/** Page state in the URL after the route (`#/runs/<name>?case=...`), so links, reloads and Back/Forward keep it.
 *  Components use useHashParams; hashParams is a one-off read for handlers (after a writeParams) and tests. */
export const hashParams = (): URLSearchParams => new URLSearchParams(window.location.hash.split("?")[1] ?? "");

// History API writes fire no event, so this one tells useHashParams to re-read the URL.
const WRITE_EVENT = "agx:params";

/** Update the query without re-routing; `push` adds a history entry. Null/empty removes a key; no-ops write nothing. */
export function writeParams(patch: Record<string, string | null | undefined>, push = false): void {
  const [path, query = ""] = window.location.hash.split("?");
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(patch)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const qs = params.toString();
  const url = `${window.location.pathname}${window.location.search}${path || "#/"}${qs ? `?${qs}` : ""}`;
  if (url === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
  if (push) history.pushState(history.state, "", url);
  else history.replaceState(history.state, "", url);
  if (guards.size) keptUrl = window.location.href; // the guarded page's URL, as it is now
  window.dispatchEvent(new Event(WRITE_EVENT));
}

const ADDRESS_EVENTS = ["hashchange", "popstate", WRITE_EVENT];

export function subscribe(onChange: () => void): () => void {
  for (const name of ADDRESS_EVENTS) window.addEventListener(name, onChange);
  return () => {
    for (const name of ADDRESS_EVENTS) window.removeEventListener(name, onChange);
  };
}

export const currentHash = () => window.location.hash;

/** One per part with unsaved changes; returns true to stay. Any one saying stay keeps the page. */
const guards = new Set<() => boolean>();

/** An allowed navigation (a hash, or ANY after allowLeaving()) whose popstate won't ask again; reset on next move. */
const ANY = Symbol("any navigation");
let granted: string | typeof ANY | null = null;

/** Leaving on purpose (saved, or discarded after its own prompt): the next navigation skips the guards. */
export function allowLeaving(): void {
  if (guards.size) granted = ANY;
}

/** Whether the app may go to `to`. A yes holds for that navigation, so each guard is asked once. */
export function mayLeave(to?: string): boolean {
  if (granted === ANY) return true;
  if ([...guards].some((stay) => stay())) return false;
  granted = guards.size && to !== undefined && to !== window.location.hash ? to : null;
  return true;
}

/** Follow an in-app link only if the page may be left; one that handled itself (a form's Cancel) is skipped. */
function onLinkClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = (e.target as Element | null)?.closest?.('a[href^="#"]');
  const to = link?.getAttribute("href");
  if (link && to && !link.getAttribute("target") && to !== window.location.hash && !mayLeave(to)) e.preventDefault();
}
const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();

/** The guarded page's URL, restored if Back/Forward (already moved when heard) gets stay; writeParams updates it. */
let keptUrl = "";
function onHistoryMove(): void {
  if (window.location.href === keptUrl) return;
  const allowed = granted === ANY || (granted !== null && window.location.hash === granted);
  granted = null;
  if (allowed || mayLeave()) {
    keptUrl = window.location.href;
    return;
  }
  history.pushState(history.state, "", keptUrl);
  window.dispatchEvent(new Event(WRITE_EVENT));
}

/** Ask `stay` before leaving: links and go() before, Back/Forward after (see keptUrl), tab close via beforeunload. */
export function guardLeaving(stay: () => boolean): () => void {
  if (!guards.size) {
    keptUrl = window.location.href;
    document.addEventListener("click", onLinkClick);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("popstate", onHistoryMove);
  }
  guards.add(stay);
  return () => {
    guards.delete(stay);
    if (guards.size) return;
    granted = null;
    document.removeEventListener("click", onLinkClick);
    window.removeEventListener("beforeunload", onUnload);
    window.removeEventListener("popstate", onHistoryMove);
  };
}
