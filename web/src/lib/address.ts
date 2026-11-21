/**
 * Page state kept in the URL after the route: `#/runs/<name>?case=...&view=...`.
 * Links open on the same state, reloads keep it, and Back and Forward step through it.
 * Components read it with useHashParams, which re-renders them; hashParams is a one-off read, for
 * an event handler that needs the URL as it is now (after a writeParams in the same event)
 * and for tests.
 */
export const hashParams = (): URLSearchParams => new URLSearchParams(window.location.hash.split("?")[1] ?? "");

// writeParams changes the URL with the History API, which fires no event of its own: this
// one tells the URL store (useHashParams) to re-read it.
const WRITE_EVENT = "agx:params";

/** Update the URL's query without re-routing the app. `push` adds a history entry (Back
 *  returns to the old state); otherwise the entry is replaced, for state too fine-grained to step
 *  back through. A null or empty value removes the key. A patch that changes nothing writes
 *  nothing, so it never adds an entry that Back would step through to no effect. */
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

/** What each part with unsaved changes says when the app is about to leave the page: true to
 *  stay. Several may be set at once (each asks in turn; the first to stay keeps the page). */
const guards = new Set<() => boolean>();

/** Whether the app may leave the page shown (go() and the app's links ask). */
export const mayLeave = (): boolean => ![...guards].some((stay) => stay());

/** A link in the app, followed only if the page may be left. After the app's own handlers (a
 *  link that handles itself, like a form's Cancel, has already prevented the default). */
function onLinkClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = (e.target as Element | null)?.closest?.('a[href^="#"]');
  if (link && !link.getAttribute("target") && link.getAttribute("href") !== window.location.hash && !mayLeave())
    e.preventDefault();
}
const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();

/** The URL of the page the guards keep. Back or Forward has already moved when it is heard: if a
 *  guard says stay, this URL goes back on as a new entry (where Back left off), so the page shown
 *  stays the form with its changes; the entry the user left is replaced, not added to. */
let keptUrl = "";
function onHistoryMove(): void {
  if (window.location.href === keptUrl) return;
  if (mayLeave()) {
    keptUrl = window.location.href;
    return;
  }
  history.pushState(history.state, "", keptUrl);
  window.dispatchEvent(new Event(WRITE_EVENT));
}

/**
 * Ask `stay` before the app leaves the page: its links and go() before they go; Back and Forward
 * once they have moved, putting the page back if the answer is stay. Closing or reloading the
 * tab gets the browser's own question. Returns the cleanup.
 */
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
    document.removeEventListener("click", onLinkClick);
    window.removeEventListener("beforeunload", onUnload);
    window.removeEventListener("popstate", onHistoryMove);
  };
}
