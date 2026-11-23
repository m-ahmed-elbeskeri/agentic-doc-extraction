import { apiFetch } from "./auth";
import { NetworkError, READ_TIMEOUT_MS, RequestTimeout, WRITE_TIMEOUT_MS } from "./timeout";

/** A failed request or job: HTTP `status`, FastAPI's `detail` as sent, and its `code` if any.
 *  Tell failures apart by `status` and `code`, never by the message text. */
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

function detailText(detail: unknown): string | null {
  if (detail === null || detail === undefined) return null;
  if (typeof detail === "string") return detail;
  const message = (detail as { message?: unknown }).message;
  return typeof message === "string" ? message : JSON.stringify(detail);
}

/** No answer (fetch itself failed, or no answer in time), or a proxy's 502-504 for a down server; any
 *  other status is the server's real answer. A TypeError from our own code is not: only fetch's own. */
export const isUnreachable = (e: unknown): boolean =>
  e instanceof NetworkError ||
  e instanceof RequestTimeout ||
  (e instanceof ApiError && [502, 503, 504].includes(e.status));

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

/** A read, given up after READ_TIMEOUT_MS without an answer (a RequestTimeout). */
export const get = <T>(url: string, signal?: AbortSignal) =>
  apiFetch(url, { signal }, { timeoutMs: READ_TIMEOUT_MS }).then((r) => parse<T>(r));
/** A JSON request (no body when undefined), returning the raw Response; given up after WRITE_TIMEOUT_MS.
 *  Uploads (multipart) do not come here: they go to apiFetch untimed, as a big file may take long to send. */
export const sendRaw = (method: string, url: string, body: unknown, signal?: AbortSignal) =>
  apiFetch(
    url,
    body === undefined
      ? { method, signal }
      : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal },
    { timeoutMs: WRITE_TIMEOUT_MS },
  );
export const send = <T>(method: string, url: string, body: unknown, signal?: AbortSignal) =>
  sendRaw(method, url, body, signal).then((r) => parse<T>(r));

/** Rejects when `signal` aborts; removes its abort listener after, so long polls don't pile them up. */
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
