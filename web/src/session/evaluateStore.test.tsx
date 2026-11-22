import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { STORAGE_KEYS } from "@/lib/storageKeys";

import type { EvaluateSetup } from "./evaluateStore";
import { createEvaluateStore, EvaluateStoreContext, useEvaluateStore } from "./evaluateStore";

const KEY = STORAGE_KEYS.evaluate;
const setup: EvaluateSetup = { profile: "offline.yaml", overrides: { "ocr.dpi": 300 }, label: "nightly" };
const keep = (value: unknown, version = 1) => sessionStorage.setItem(KEY, JSON.stringify({ version, value }));

describe("evaluateStore", () => {
  it("has nothing to give back before anything is chosen", () => {
    expect(createEvaluateStore().readSetup()).toBeNull();
  });

  it("restores the tab's choice after a reload, from sessionStorage", () => {
    createEvaluateStore().writeSetup(setup);
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toEqual({ version: 1, value: setup });
    expect(createEvaluateStore().readSetup()).toEqual(setup); // a new store: the page loaded again
  });

  it.each([
    ["a profile that is not a string", { ...setup, profile: 3 }],
    ["overrides that are not an object", { ...setup, overrides: [] }],
    ["no label", { profile: "offline.yaml", overrides: {} }],
    ["not an object at all", "offline.yaml"],
  ])("drops a kept choice with %s, and forgets it", (_what, value) => {
    keep(value);
    expect(createEvaluateStore().readSetup()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("drops a choice an older app kept", () => {
    keep(setup, 0);
    expect(createEvaluateStore().readSetup()).toBeNull();
  });

  it("answers from memory first, so a change to storage behind its back is not read", () => {
    const store = createEvaluateStore();
    store.writeSetup(setup);
    keep({ ...setup, label: "edited elsewhere" });
    expect(store.readSetup()).toBe(setup);
  });
});

describe("useEvaluateStore", () => {
  it("gives the store its provider holds", () => {
    const store = createEvaluateStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <EvaluateStoreContext.Provider value={store}>{children}</EvaluateStoreContext.Provider>
    );
    expect(renderHook(() => useEvaluateStore(), { wrapper }).result.current).toBe(store);
  });

  it("says what is missing when no provider is set", () => {
    expect(() => renderHook(() => useEvaluateStore())).toThrow(/EvaluateStoreContext provider/);
  });
});
