import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { hashParams, writeParams } from "@/lib/address";

import { useHashParams, useRoute } from "./useAddress";

describe("hash state", () => {
  beforeEach(() => history.replaceState(null, "", "/#/runs/r1?case=a"));

  it("reads the query after the route", () => {
    expect(hashParams().get("case")).toBe("a");
  });

  it("sets and removes keys, keeping the route", () => {
    writeParams({ view: "page", case: null });
    expect(window.location.hash).toBe("#/runs/r1?view=page");
  });

  it("adds a history entry only when asked", () => {
    const before = history.length;
    writeParams({ tab: "fields" });
    expect(history.length).toBe(before);
    writeParams({ tab: "config" }, true);
    expect(history.length).toBe(before + 1);
    expect(hashParams().get("tab")).toBe("config");
  });
});

describe("useHashParams", () => {
  beforeEach(() => history.replaceState(null, "", "/#/runs/r1?case=a"));

  it("re-renders on a write by any component, and on a change from outside", () => {
    const { result } = renderHook(() => useHashParams());
    expect(result.current.get("case")).toBe("a");
    act(() => writeParams({ case: "b", view: "page" }));
    expect(result.current.get("case")).toBe("b");
    expect(result.current.get("view")).toBe("page");
    act(() => {
      history.replaceState(null, "", "/#/runs/r1?case=c");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(result.current.get("case")).toBe("c");
  });

  it("keeps the same params object while the address is unchanged", () => {
    const { result, rerender } = renderHook(() => useHashParams());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});

describe("useRoute", () => {
  beforeEach(() => history.replaceState(null, "", "/#/runs/r1?case=a"));

  it("follows links, Back and writes to the params", () => {
    const { result } = renderHook(() => useRoute());
    expect(result.current).toEqual({ view: "runs", arg: "r1" });
    act(() => writeParams({ vs: "r0" }));
    expect(result.current).toEqual({ view: "runs", arg: "r1" }); // a param is not the route
    act(() => {
      history.replaceState(null, "", "/#/datasets/suite.yaml");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(result.current).toEqual({ view: "datasets", arg: "suite.yaml" });
  });
});
