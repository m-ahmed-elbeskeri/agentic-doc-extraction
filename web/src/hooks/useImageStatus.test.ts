import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as auth from "@/api/auth";
import { resetModuleState } from "@/lib/moduleState";

import { useImageStatus } from "./useImageStatus";

const URL = "/api/documents/a.pdf/pages/1";

beforeEach(() => auth.setApiToken("t0ken"));
afterEach(() => {
  vi.restoreAllMocks();
  resetModuleState();
});

describe("useImageStatus", () => {
  it("renews an expired session once and asks again, then reports a second failure", async () => {
    const renew = vi.spyOn(auth, "startSession").mockResolvedValue("accepted");
    const { result } = renderHook(() => useImageStatus(URL));
    expect(result.current.src).toBe(URL);

    act(() => result.current.onError());
    expect(result.current.failed).toBe(false); // still loading while the session is renewed
    await act(async () => {});
    expect(renew).toHaveBeenCalledTimes(1);
    expect(result.current.src).toBe(`${URL}?retry=1`); // a new request, past any cached failure
    expect(result.current.failed).toBe(false);

    act(() => result.current.onError());
    await act(async () => {});
    expect(result.current.failed).toBe(true);
    expect(renew).toHaveBeenCalledTimes(1); // no loop
  });

  it("shows the retried image once it loads", async () => {
    vi.spyOn(auth, "startSession").mockResolvedValue("accepted");
    const { result } = renderHook(() => useImageStatus(URL));
    act(() => result.current.onError());
    await act(async () => {});
    act(() => result.current.onLoad());
    expect(result.current).toMatchObject({ ready: true, failed: false, src: `${URL}?retry=1` });
  });

  it("fails at once without a token, and when the session is refused", async () => {
    const renew = vi.spyOn(auth, "startSession").mockResolvedValue("refused");
    const { result } = renderHook(() => useImageStatus(URL));
    act(() => result.current.onError());
    await act(async () => {});
    expect(renew).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ failed: true, src: URL });

    auth.setApiToken(null);
    const other = renderHook(() => useImageStatus(URL));
    act(() => other.result.current.onError());
    expect(other.result.current.failed).toBe(true);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it("asks for the image again when the server could not be reached to renew the session", async () => {
    vi.spyOn(auth, "startSession").mockResolvedValue("unreachable");
    const { result } = renderHook(() => useImageStatus(URL));
    act(() => result.current.onError());
    await act(async () => {});
    expect(result.current).toMatchObject({ failed: false, src: URL + "?retry=1" });
  });

  it("shares one renewal while it is pending, and the test reset ends it", () => {
    const renew = vi.spyOn(auth, "startSession").mockReturnValue(new Promise(() => {})); // never answers
    const one = renderHook(() => useImageStatus(URL));
    const two = renderHook(() => useImageStatus("/q"));
    act(() => one.result.current.onError());
    act(() => two.result.current.onError());
    expect(renew).toHaveBeenCalledTimes(1);
    resetModuleState(); // as testSetup does after each test
    const three = renderHook(() => useImageStatus("/r"));
    act(() => three.result.current.onError());
    expect(renew).toHaveBeenCalledTimes(2);
  });

  it("starts a new URL as loading, with its own retry", async () => {
    vi.spyOn(auth, "startSession").mockResolvedValue("accepted");
    const { result, rerender } = renderHook(({ url }) => useImageStatus(url), { initialProps: { url: URL } });
    act(() => result.current.onError());
    await act(async () => {});
    rerender({ url: "/p?x=1" });
    expect(result.current).toMatchObject({ ready: false, failed: false, src: "/p?x=1" });
    act(() => result.current.onError());
    await act(async () => {});
    expect(result.current.src).toBe("/p?x=1&retry=1");
  });
});
