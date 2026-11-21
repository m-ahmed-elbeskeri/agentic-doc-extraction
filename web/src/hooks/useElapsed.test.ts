import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useElapsed } from "./useElapsed";

beforeEach(() => vi.useFakeTimers({ now: 100_000 }));
afterEach(() => vi.useRealTimers());

describe("useElapsed", () => {
  it("is 0 while nothing runs, and sets no timer", () => {
    const { result } = renderHook(() => useElapsed(null));
    expect(result.current).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("counts whole seconds from the start time, not from mounting", () => {
    const { result } = renderHook(() => useElapsed(100_000 - 30_000)); // started 30 s ago
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe(31);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(result.current).toBe(33);
  });

  it("stops ticking once the run ends", () => {
    const { result, rerender } = renderHook<number, { since: number | null }>(({ since }) => useElapsed(since), {
      initialProps: { since: 100_000 },
    });
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(1);
    rerender({ since: null });
    expect(result.current).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
