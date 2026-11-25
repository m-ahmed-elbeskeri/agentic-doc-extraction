/** Optional API token (server/auth.py), sent as a bearer header; `POST /api/session` also sets a cookie
 *  for <img>, which cannot send headers. Concurrent 401s share one prompt; only accepted tokens are stored. */

import { onResetModuleState } from "@/lib/moduleState";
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
/** The token, read from storage on first use (undefined until then), not when the module loads. */
let kept: string | null | undefined;
const current = (): string | null => (kept === undefined ? (kept = stored()) : kept);

/** Whether a token is known (so a session cookie can be renewed). */
export const hasApiToken = (): boolean => current() !== null;

export function setApiToken(next: string | null): void {
  kept = next;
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
/** Told when the asking is over: a token accepted, or the question declined. Until then the prompt
 *  can show that the token given is being checked. */
let settled: (() => void) | null = null;
/** Shared by every request refused while a prompt is open. */
let asking: Promise<string | null> | null = null;

export function setTokenPrompt(next: Prompt | null, onSettled: (() => void) | null = null): void {
  prompt = next;
  settled = onSettled;
  asking = null;
}

onResetModuleState(() => {
  kept = undefined;
  prompt = null;
  settled = null;
  asking = null;
});

const bearer = (init: RequestInit | undefined, value: string): RequestInit => {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${value}`);
  return { ...init, headers };
};
const withToken = (init: RequestInit | undefined): RequestInit => {
  const token = current();
  return token ? bearer(init, token) : (init ?? {});
};

/** What `POST /api/session` said of a token: accepted (the image cookie is set), refused (a 401), or
 *  unreachable (a network failure or timeout: the token is neither good nor bad, only unchecked). */
export type SessionOutcome = "accepted" | "refused" | "unreachable";

/** Sets the image cookie for a token, and says whether the server took it. */
export async function startSession(value: string | null = current()): Promise<SessionOutcome> {
  if (!value) return "refused";
  try {
    // Timed: the token prompt waits on this answer.
    const res = await fetchWithin("/api/session", bearer({ method: "POST" }, value), READ_TIMEOUT_MS);
    return res.status === 401 ? "refused" : "accepted";
  } catch {
    return "unreachable";
  }
}

/** A token kept from earlier in this tab: dropped only if the server now refuses it. */
export async function resumeSession(): Promise<void> {
  const was = current();
  if (was && (await startSession(was)) === "refused" && current() === was) setApiToken(null);
}

/** The prompt's reasons after a first try: the token was refused, or could not be checked. */
export const REFUSED = "that token was refused";
export const UNREACHABLE = "the server could not be reached to check that token";

async function reasonOf(res: Response): Promise<string> {
  try {
    const detail = ((await res.clone().json()) as { detail?: unknown }).detail;
    return typeof detail === "string" ? detail : "this server needs its API token";
  } catch {
    return "this server needs its API token";
  }
}

/** Prompts until the server accepts a token or the user declines (null). Only an accepted token is
 *  stored: one the server could not check is asked for again, saying so. */
function askOnce(reason: string): Promise<string | null> {
  const ask = prompt;
  if (!ask) return Promise.resolve(null);
  if (!asking) {
    asking = (async () => {
      for (let why = reason; ;) {
        const given = await ask(why);
        if (!given) return null;
        const outcome = await startSession(given);
        if (outcome === "accepted") {
          setApiToken(given);
          return given;
        }
        why = outcome === "refused" ? REFUSED : UNREACHABLE;
      }
    })();
    // Cleared however the asking ends. The promise is awaited by the requests that asked; this
    // handler only tidies up, so it must not leave a rejection of its own unhandled.
    asking
      .catch(() => null)
      .finally(() => {
        asking = null;
        settled?.();
      })
      .catch(() => {});
  }
  return asking;
}

/** fetch with the token. A 401 asks for the token (once for every request refused meanwhile) and
 *  sends the request again, once. */
export async function apiFetch(url: string, init?: RequestInit, { timeoutMs }: { timeoutMs?: number } = {}) {
  // Each attempt is timed on its own, so the time spent answering the token prompt never counts.
  const attempt = (i: RequestInit) => (timeoutMs ? fetchWithin(url, i, timeoutMs) : netFetch(url, i));
  const sent = current();
  const res = await attempt(withToken(init));
  if (res.status !== 401) return res;
  // Another request already got a new token: retry with it, no prompt.
  const now = current();
  if (now && now !== sent) return attempt(bearer(init, now));
  const given = await askOnce(await reasonOf(res));
  if (!given) return res; // declined: the 401 stands, and says why
  return attempt(bearer(init, given));
}
