/** Choices remembered in this browser (localStorage). Storage can be blocked (a private window,
 *  site data turned off): a read then finds nothing and a write is dropped, so a choice lasts for
 *  the visit instead of the app failing. */

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* blocked: see above */
  }
}

/** State for this tab only (sessionStorage): kept across a reload, gone with the tab; nothing is
 *  kept when storage is blocked. Each value is kept with its shape's `version`, and read back only
 *  if that version matches and `isShape` accepts it: one written by an older app, or edited by
 *  hand, is dropped rather than trusted. */
export function readSession<T>(key: string, version: number, isShape: (value: unknown) => value is T): T | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(key);
  } catch {
    return null; // blocked
  }
  if (raw === null) return null;
  try {
    const kept = JSON.parse(raw) as unknown;
    if (isRecord(kept) && kept.version === version && isShape(kept.value)) return kept.value;
  } catch {
    /* not JSON */
  }
  sessionStorage.removeItem(key);
  return null;
}

export function writeSession(key: string, version: number, value: unknown): void {
  try {
    if (value === null || value === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ version, value }));
  } catch {
    /* blocked: nothing is kept */
  }
}

/** A plain object (not null, not an array), for the shape checks of what is read back. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
