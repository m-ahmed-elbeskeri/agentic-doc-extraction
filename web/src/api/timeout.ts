/** Reads give up after READ_TIMEOUT_MS without an answer. Uploads and long jobs are not timed this
 *  way: a job is queued at once and followed by polling, each poll a timed read. */
export const READ_TIMEOUT_MS = 30_000;

/** A request the server did not answer in time. Counts as unreachable (http's isUnreachable). */
export class RequestTimeout extends Error {
  constructor(readonly ms: number) {
    super(`the server did not answer within ${Math.round(ms / 1000)} s`);
    this.name = "RequestTimeout";
  }
}

/** fetch, aborted after `ms` without a response; the caller's own abort still wins. */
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
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (timedOut && !outer?.aborted) throw new RequestTimeout(ms);
    throw e;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}
