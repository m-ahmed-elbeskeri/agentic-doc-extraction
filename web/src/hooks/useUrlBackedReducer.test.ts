import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashParams } from "@/lib/address";

import { useUrlBackedReducer } from "./useUrlBackedReducer";

/** A counter in the URL (`n`) beside a local note. */
interface S {
  n: number;
  note: string;
}
type A = { type: "inc" } | { type: "note"; note: string };
const spec = (inputs: readonly unknown[] = []) => ({
  inputs,
  read: (params: URLSearchParams, prev: S | null): S => ({ n: Number(params.get("n") ?? 0), note: prev?.note ?? "" }),
  reduce: (s: S, a: A): S => (a.type === "inc" ? { ...s, n: s.n + 1 } : { ...s, note: a.note }),
  toUrl: (s: S) => ({ n: String(s.n) }),
});

beforeEach(() => history.replaceState(null, "", "/#/x?n=1"));

describe("useUrlBackedReducer", () => {
  it("starts from the URL, and writes each event's result once", () => {
    const { result } = renderHook(() => useUrlBackedReducer(spec()));
    expect(result.current[0]).toEqual({ n: 1, note: "" });
    const write = vi.spyOn(history, "replaceState");
    act(() => {
      result.current[1]({ type: "inc" });
      result.current[1]({ type: "inc" });
      result.current[1]({ type: "note", note: "hi" });
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(hashParams().get("n")).toBe("3");
    expect(result.current[0]).toEqual({ n: 3, note: "hi" });
  });

  it("follows a URL change, keeping the local part and writing nothing back", () => {
    const { result } = renderHook(() => useUrlBackedReducer(spec()));
    act(() => result.current[1]({ type: "note", note: "kept" }));
    const write = vi.spyOn(history, "replaceState");
    act(() => {
      history.pushState(null, "", "/#/x?n=7");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current[0]).toEqual({ n: 7, note: "kept" });
    expect(write).not.toHaveBeenCalled();
  });

  it("re-reads the URL when an input changes, and keeps one dispatch for every render", () => {
    const { result, rerender } = renderHook(({ input }) => useUrlBackedReducer(spec([input])), {
      initialProps: { input: "a" },
    });
    const first = result.current[1];
    history.replaceState(null, "", "/#/x?n=5"); // not announced: only the input change reveals it
    rerender({ input: "b" });
    expect(result.current[0].n).toBe(5);
    expect(result.current[1]).toBe(first);
  });
});
