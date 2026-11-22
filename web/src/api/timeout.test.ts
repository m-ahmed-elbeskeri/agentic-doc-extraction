import { afterEach, describe, expect, it, vi } from "vitest";

import { get, isUnreachable } from "./http";
import { fetchWithin, READ_TIMEOUT_MS, RequestTimeout } from "./timeout";

afterEach(() => vi.useRealTimers());

/** A fetch that never answers, but rejects as the browser does when its signal aborts. */
const hangingFetch = () =>
  vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      ),
  );

describe("read timeout", () => {
  it("gives up on a read the server does not answer, saying it timed out, as unreachable", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hangingFetch());
    const read = get("/api/runs").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    const failure = await read;
    expect(failure).toBeInstanceOf(RequestTimeout);
    expect((failure as Error).message).toBe("the server did not answer within 30 s");
    expect(isUnreachable(failure)).toBe(true); // so a poll tries again
  });

  it("lets the caller's own abort through as an abort, not a timeout", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const controller = new AbortController();
    const read = fetchWithin("/x", { signal: controller.signal }, 1000).catch((e: unknown) => e);
    controller.abort();
    expect(await read).not.toBeInstanceOf(RequestTimeout);
  });

  it("does not time a read that answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("[]", { status: 200 }))),
    );
    await expect(get("/api/runs")).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0); // the timer is cleared
  });
});
