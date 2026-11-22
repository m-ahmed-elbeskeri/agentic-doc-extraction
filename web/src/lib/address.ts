/** Page state in the URL after the route (`#/runs/<name>?case=...`), so links, reloads and Back/Forward keep it.
 *  Components use useHashParams; hashParams is a one-off read for handlers (after a writeParams) and tests. */
export const hashParams = (): URLSearchParams => new URLSearchParams(window.location.hash.split("?")[1] ?? "");

// History API writes fire no event, so this one tells useHashParams (and the leave guards) to re-read the URL.
export const WRITE_EVENT = "agx:params";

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
