/**
 * The server's optional API token (server/auth.py), sent as a bearer header. `POST /api/session`
 * also sets a cookie, for <img> requests, which cannot send headers. Concurrent 401s share one
 * prompt, and a token is stored only once the server accepts it.
 */

import { STORAGE_KEYS } from "../lib/storageKeys";

const KEY = STORAGE_KEYS.token;

const stored = (): string | null => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null; // storage blocked: the token lasts for this page only
  }
};
let token: string | null = stored();

export const apiToken = (): string | null => token;

export function setApiToken(next: string | null): void {
  token = next;
  try {
    if (next) sessionStorage.setItem(KEY, next);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* blocked: kept in memory for this page */
  }
}

/** Asks for the token, saying why (the server's words); null when the user declines. */
type Prompt = (reason: string) => Promise<string | null>;
let prompt: Prompt | null = null;
/** The open prompt, shared by every request refused while it is open. */
let asking: Promise<string | null> | null = null;

/** App's dialog, while it is rendered. */
export function setTokenPrompt(next: Prompt | null): void {
  prompt = next;
  asking = null;
}

/** For tests: the module's state as a fresh page has it (no token, no prompt, nothing asked). */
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

/** Sets the image cookie for `value`. False only on a 401: a network failure is not a refusal
 *  (the bearer header still works, and the next 401 asks again). */
export async function startSession(value: string | null = token): Promise<boolean> {
  if (!value) return false;
  try {
    return (await fetch("/api/session", bearer({ method: "POST" }, value))).status !== 401;
  } catch {
    return true;
  }
}

/** Re-sets the cookie for a stored token, dropping the token if the server now refuses it. */
export async function resumeSession(): Promise<void> {
  const kept = token;
  if (kept && !(await startSession(kept)) && token === kept) setApiToken(null);
}

export const REFUSED = "that token was refused";

/** The server's reason for a 401, for the prompt. */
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

/** fetch with the token. A 401 prompts (see askOnce) and the request is retried once. */
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const sent = token;
  const res = await fetch(url, withToken(init));
  if (res.status !== 401) return res;
  // Another request set a new token meanwhile: retry with it, no prompt.
  if (token && token !== sent) return fetch(url, bearer(init, token));
  const given = await askOnce(await reasonOf(res));
  if (!given) return res; // declined: the 401 stands, and says why
  return fetch(url, bearer(init, given));
}
