/** The app's HTTP: JSON requests, their failures as ApiErrors, and an abortable wait. client.ts
 *  builds every call on these; pollJob.ts follows a queued job with them. */

import { apiFetch } from "./auth";

/** A failed request, or a job that failed: the HTTP `status`, FastAPI's `detail` as sent (a string
 *  or an object), and its machine-readable `code` when the detail carries one. Code tells failures
 *  apart by `status` and `code`, never by the wording of the message. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: unknown,
    readonly code?: string,
    message: string = detailText(detail) ?? `request failed (${status})`,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** A detail in words: the string itself, an object's `message`, or the object as JSON. */
function detailText(detail: unknown): string | null {
  if (detail === null || detail === undefined) return null;
  if (typeof detail === "string") return detail;
  const message = (detail as { message?: unknown }).message;
  return typeof message === "string" ? message : JSON.stringify(detail);
}

/** The API could not be reached: no answer at all, or a proxy's 502-504 for a server that is
 *  down, restarting or overloaded. Anything else (404, 500) is the server's real answer. */
export const isUnreachable = (e: unknown): boolean =>
  e instanceof TypeError || (e instanceof ApiError && [502, 503, 504].includes(e.status));

const codeOf = (detail: unknown): string | undefined => {
  const code = typeof detail === "object" && detail !== null ? (detail as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
};

export async function parse<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let detail: unknown = null;
  try {
    detail = ((await res.json()) as { detail?: unknown }).detail ?? null;
  } catch {
    /* not JSON */
  }
  throw new ApiError(res.status, detail, codeOf(detail), detailText(detail) ?? `${res.status} ${res.statusText}`);
}

export const get = <T>(url: string, signal?: AbortSignal) => apiFetch(url, { signal }).then((r) => parse<T>(r));
/** A JSON request (none for an undefined body), its response as it came (for a caller that reads
 *  the status itself). */
export const sendRaw = (method: string, url: string, body: unknown, signal?: AbortSignal) =>
  apiFetch(
    url,
    body === undefined
      ? { method, signal }
      : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal },
  );
export const send = <T>(method: string, url: string, body: unknown, signal?: AbortSignal) =>
  sendRaw(method, url, body, signal).then((r) => parse<T>(r));

/** Wait `ms`, or reject at once when `signal` aborts. The abort listener goes when the wait
 *  ends, so a long poll does not pile up one per round on the job's signal. */
export const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error); // an AbortError, unless abort() was given another reason
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
