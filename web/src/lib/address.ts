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
  if (guards.size) leave.keptUrl = window.location.href; // the guarded page's URL, as it is now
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

/**
 * Leave guards. All their state is in `leave`:
 *   stays    one per part with unsaved changes; true = stay (any one keeps the page)
 *   granted  a navigation already allowed: a hash, or ANY (allowLeaving); its popstate is not asked again
 *   keptUrl  the guarded page's URL, put back when Back/Forward is answered with stay
 *
 *   event                         asks the guards?      then
 *   link click / go(to)           yes, unless ANY       yes: granted = to, navigate;  no: stay
 *   allowLeaving()                no                    granted = ANY
 *   popstate, no guard or keptUrl no                    nothing (no form, or our own put-back)
 *   popstate, granted matches     no                    keptUrl = here, granted = null
 *   popstate, otherwise           yes                   yes: keptUrl = here;  no: push keptUrl back
 *   writeParams (guards set)      no                    keptUrl = here
 *   last guard removed            -                     granted = null; click and beforeunload off
 */
const ANY = Symbol("any navigation");
const leave = {
  stays: new Set<() => boolean>(),
  granted: null as string | typeof ANY | null,
  keptUrl: "",
};
const guards = leave.stays;

/** Tests: drop every guard and its listeners, as a fresh page. */
export function resetGuardsForTests(): void {
  leave.stays.clear();
  leave.granted = null;
  leave.keptUrl = "";
  detach();
}

/** Leaving on purpose (saved, or discarded after its own prompt): the next navigation skips the guards. */
function allowLeaving(): void {
  if (guards.size) leave.granted = ANY;
}

/** Whether the app may go to `to`. A yes holds for that navigation, so each guard is asked once. */
function mayLeave(to?: string): boolean {
  if (leave.granted === ANY) return true;
  if ([...guards].some((stay) => stay())) return false;
  leave.granted = guards.size && to !== undefined && to !== window.location.hash ? to : null;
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

function onHistoryMove(): void {
  if (!guards.size || window.location.href === leave.keptUrl) return;
  const allowed = leave.granted === ANY || (leave.granted !== null && window.location.hash === leave.granted);
  leave.granted = null;
  if (allowed || mayLeave()) {
    leave.keptUrl = window.location.href;
    return;
  }
  // A new entry, not history.forward()/back(): the move's direction and distance are unknown here,
  // so stepping back to the page could miss it. The cost: the entry the user left is replaced.
  history.pushState(history.state, "", leave.keptUrl);
  window.dispatchEvent(new Event(WRITE_EVENT));
}

/** Ask `stay` before leaving: links and go() before, Back/Forward after (see keptUrl), tab close via beforeunload. */
function guardLeaving(stay: () => boolean): () => void {
  if (!guards.size) {
    leave.keptUrl = window.location.href;
    document.addEventListener("click", onLinkClick);
    window.addEventListener("beforeunload", onUnload);
  }
  guards.add(stay);
  return () => {
    guards.delete(stay);
    if (guards.size) return;
    leave.granted = null;
    detach();
  };
}

function detach(): void {
  document.removeEventListener("click", onLinkClick);
  window.removeEventListener("beforeunload", onUnload);
}

// Listening from the start, before the app's own URL listeners: in a browser React renders between
// two listeners of one event, so the new page would unmount the form, and remove a listener added
// later, before it could ask.
if (typeof window !== "undefined") window.addEventListener("popstate", onHistoryMove);

/** The one way in to the leave guards (their state is `leave`, above):
 *  - `add(stay)`: ask `stay` before the app leaves the page; returns the cleanup.
 *  - `mayLeave(to)`: whether the app may go to `to` (go() and in-app links ask it).
 *  - `allowNext()`: the page is being left on purpose; the next navigation skips the guards. */
export const leaveGuards = { add: guardLeaving, mayLeave, allowNext: allowLeaving };
