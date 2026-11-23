// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { startSession } from "./auth";
import { api } from "./client";
import { get, isUnreachable } from "./http";
import { fetchWithin, NetworkError, READ_TIMEOUT_MS, RequestTimeout, WRITE_TIMEOUT_MS } from "./timeout";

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

  it("gives up on a read whose body stalls after its headers came in time", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        // Headers at once, then one chunk and nothing more; the body errors when the signal aborts, as in the browser.
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("[1,"));
            init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
          },
        });
        return Promise.resolve(new Response(body, { status: 200 }));
      }),
    );
    const read = get("/api/runs").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    const failure = await read;
    expect(failure).toBeInstanceOf(RequestTimeout);
    expect((failure as Error).message).toBe("the server did not answer within 30 s");
  });

  it("marks fetch's own failure as the network's, and keeps its message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    const failure = await get("/api/runs").catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(NetworkError);
    expect((failure as Error).message).toBe("Failed to fetch");
    expect(isUnreachable(failure)).toBe(true);
    const sent = await fetchWithin("/x", undefined, 1000).catch((e: unknown) => e);
    expect(sent).toBeInstanceOf(NetworkError);
  });

  it("answers a read with no body (204)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))),
    );
    expect((await fetchWithin("/x", undefined, 1000)).status).toBe(204);
  });
});

describe("write timeout", () => {
  it("gives up on a write the server does not answer, after the longer write time", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hangingFetch());
    const save = api.setEnv({ name: "X", value: "1", persist: false }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    expect(vi.getTimerCount()).toBe(1); // a read would have given up by now; a write still waits
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS - READ_TIMEOUT_MS);
    const failure = await save;
    expect(failure).toBeInstanceOf(RequestTimeout);
    expect((failure as Error).message).toBe("the server did not answer within 60 s");
  });

  it("does not leave the token prompt waiting on a session the server never answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hangingFetch());
    const started = startSession("s3cret");
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    await expect(started).resolves.toBe("unreachable"); // no answer is not a refusal, nor an acceptance
  });
});
