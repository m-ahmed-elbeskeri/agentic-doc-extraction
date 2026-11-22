/** localStorage choices. If storage is blocked (private window, site data off), reads find nothing and writes drop. */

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

/** Per-tab state (sessionStorage, survives reload). Read back only if `version` matches and `isShape` accepts it,
 *  so a value from an older app or edited by hand is dropped, not trusted. */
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
  try {
    sessionStorage.removeItem(key); // the bad value, so it is not read again
  } catch {
    /* storage refused the removal: the value is dropped on the next read too */
  }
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

/** A plain object: not null, not an array. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
