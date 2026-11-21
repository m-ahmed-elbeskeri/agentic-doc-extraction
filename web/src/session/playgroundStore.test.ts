import { describe, expect, it } from "vitest";

import { createPlaygroundStore } from "./playgroundStore";

describe("playgroundStore", () => {
  it("remembers which result the Playground opened", () => {
    const store = createPlaygroundStore();
    expect(store.openedRun()).toBeNull();
    store.markOpened("r1");
    expect(store.openedRun()).toBe("r1");
  });

  it("keeps the setup for this visit, and all but the uploaded PDF across a reload", () => {
    sessionStorage.clear();
    const file = new File(["%PDF"], "mine.pdf");
    const store = createPlaygroundStore();
    store.writeSetup({ file, sample: "a.pdf", profile: "offline.yaml", overrides: { x: 1 } });
    expect(store.readSetup()).toMatchObject({ file, lostFile: null });
    expect(createPlaygroundStore().readSetup()).toEqual({
      file: null,
      sample: "a.pdf",
      profile: "offline.yaml",
      overrides: { x: 1 },
      lostFile: "mine.pdf",
    });
  });
});
