/** Optional API token (server/auth.py), sent as a bearer header; `POST /api/session` also sets a cookie
 *  for <img>, which cannot send headers. Concurrent 401s share one prompt; only accepted tokens are stored. */

import { STORAGE_KEYS } from "@/lib/storageKeys";

import { fetchWithin, netFetch, READ_TIMEOUT_MS } from "./timeout";

const KEY = STORAGE_KEYS.token;

const stored = (): string | null => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null; // storage blocked: the token lasts for this page only
  }
};
let token: string | null = stored();

/** Whether a token is known (so a session cookie can be renewed). */
export const hasApiToken = (): boolean => token !== null;

export function setApiToken(next: string | null): void {
  token = next;
  try {
    if (next) sessionStorage.setItem(KEY, next);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
}

/** Asks for the token, given the server's reason; null when declined. */
type Prompt = (reason: string) => Promise<string | null>;
let prompt: Prompt | null = null;
/** Shared by every request refused while a prompt is open. */
let asking: Promise<string | null> | null = null;

export function setTokenPrompt(next: Prompt | null): void {
  prompt = next;
  asking = null;
}

export function resetAuthForTests(): void {
  token = null;
  prompt = null;
  asking = null;
}

const bearer = (init: RequestInit | undefined, value: string): RequestInit => {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${value}`);
  return { ...init, headers };
};
const withToken = (init: RequestInit | undefined): RequestInit => (token ? bearer(init, token) : (init ?? {}));

/** Sets the image cookie. False only on a 401: a network failure or timeout is not a refusal. */
export async function startSession(value: string | null = token): Promise<boolean> {
  if (!value) return false;
  try {
    // Timed: the token prompt waits on this answer.
    return (await fetchWithin("/api/session", bearer({ method: "POST" }, value), READ_TIMEOUT_MS)).status !== 401;
  } catch {
    return true;
  }
}

export async function resumeSession(): Promise<void> {
  const kept = token;
  if (kept && !(await startSession(kept)) && token === kept) setApiToken(null);
}

export const REFUSED = "that token was refused";

async function reasonOf(res: Response): Promise<string> {
  try {
    const detail = ((await res.clone().json()) as { detail?: unknown }).detail;
    return typeof detail === "string" ? detail : "this server needs its API token";
  } catch {
    return "this server needs its API token";
  }
}

/** Prompts until the server accepts a token or the user declines (null). */
function askOnce(reason: string): Promise<string | null> {
  const ask = prompt;
  if (!ask) return Promise.resolve(null);
  if (!asking) {
    asking = (async () => {
      for (let why = reason; ; why = REFUSED) {
        const given = await ask(why);
        if (!given) return null;
        if (await startSession(given)) {
          setApiToken(given);
          return given;
        }
      }
    })();
    void asking.finally(() => {
      asking = null;
    });
  }
  return asking;
}

/** fetch with the token; a 401 prompts and retries once. */
export async function apiFetch(url: string, init?: RequestInit, { timeoutMs }: { timeoutMs?: number } = {}) {
  // Each attempt is timed on its own, so the time spent answering the token prompt never counts.
  const attempt = (i: RequestInit) => (timeoutMs ? fetchWithin(url, i, timeoutMs) : netFetch(url, i));
  const sent = token;
  const res = await attempt(withToken(init));
  if (res.status !== 401) return res;
  // Another request already got a new token: retry with it, no prompt.
  if (token && token !== sent) return attempt(bearer(init, token));
  const given = await askOnce(await reasonOf(res));
  if (!given) return res; // declined: the 401 stands, and says why
  return attempt(bearer(init, given));
}
