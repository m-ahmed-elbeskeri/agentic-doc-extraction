/**
 * The server's optional API token (server/auth.py). Requests send it as a bearer header; the
 * session cookie that `POST /api/session` sets is for <img> requests, which cannot send headers.
 * A 401 asks the user once for all requests refused together, and a token is kept only after
 * the server accepts it.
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
/** The question being asked now, which every refused request waits on. */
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

/** Set the session cookie for the token, so page images load too. False when the server
 *  refused the token (401); no answer is not a refusal: the bearer header still covers the
 *  app's own requests, and the next refused one asks again. */
export async function startSession(value: string | null = token): Promise<boolean> {
  if (!value) return false;
  try {
    return (await fetch("/api/session", bearer({ method: "POST" }, value))).status !== 401;
  } catch {
    return true;
  }
}

/** The token kept from earlier in this tab: start its session again (so page images load), and
 *  forget it if the server now refuses it (its token changed). */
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

/** The token, asked for once for every request refused while the question is open, and again
 *  while the server refuses what is given. */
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

/** fetch, with the API token once it is known; a request refused for want of it is asked for
 *  (once for all refused together) and sent again, once. */
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const sent = token;
  const res = await fetch(url, withToken(init));
  if (res.status !== 401) return res;
  // Refused with a token that has changed since it was sent: the new one, without asking.
  if (token && token !== sent) return fetch(url, bearer(init, token));
  const given = await askOnce(await reasonOf(res));
  if (!given) return res; // declined: the 401 stands, and says why
  return fetch(url, bearer(init, given));
}
