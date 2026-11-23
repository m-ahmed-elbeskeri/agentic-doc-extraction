/** Reads give up after READ_TIMEOUT_MS without an answer. Uploads and long jobs are not timed this
 *  way: a job is queued at once and followed by polling, each poll a timed read. */
export const READ_TIMEOUT_MS = 30_000;

/** JSON writes (save, delete, cancel) give up after this: longer than a read, as the server may write files first. */
export const WRITE_TIMEOUT_MS = 60_000;

/** A request the server did not answer in time. Counts as unreachable (http's isUnreachable). */
export class RequestTimeout extends Error {
  constructor(readonly ms: number) {
    super(`the server did not answer within ${Math.round(ms / 1000)} s`);
    this.name = "RequestTimeout";
  }
}

/** fetch itself failed (no connection, the server down): its TypeError, marked as the network's, so a
 *  TypeError from our own code is never taken for an unreachable server. Keeps the browser's message. */
export class NetworkError extends Error {
  constructor(cause: TypeError) {
    super(cause.message || "the server could not be reached", { cause });
    this.name = "NetworkError";
  }
}

/** Turns the browser's network TypeError into a NetworkError; aborts and anything else pass as they are. */
const marked = (e: unknown): unknown => (e instanceof TypeError ? new NetworkError(e) : e);

/** fetch, with a network failure as a NetworkError. */
export async function netFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    throw marked(e);
  }
}

/** Statuses whose Response cannot be given a body, not even an empty one. */
const NULL_BODY = [101, 204, 205, 304];

/** fetch, aborted after `ms` without the whole answer (headers and body); the caller's own abort
 *  still wins. The body is read within the time, so the Response returned holds it in memory. */
export async function fetchWithin(url: string, init: RequestInit | undefined, ms: number): Promise<Response> {
  const outer = init?.signal ?? undefined;
  outer?.throwIfAborted();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  const onAbort = () => controller.abort(outer?.reason);
  outer?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    // A stalled body would otherwise hang the read after its headers came in time.
    const body = await res.arrayBuffer();
    return new Response(NULL_BODY.includes(res.status) ? null : body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  } catch (e) {
    if (timedOut && !outer?.aborted) throw new RequestTimeout(ms);
    throw marked(e);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}
