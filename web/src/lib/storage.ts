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

/** State for this tab only (sessionStorage): kept across a reload, gone with the tab. As above,
 *  blocked storage means nothing is kept. */
export function readSession<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* blocked: see above */
  }
}
