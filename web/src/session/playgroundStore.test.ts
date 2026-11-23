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

  it("drops a kept setup that is not as this app keeps it, instead of using it", () => {
    sessionStorage.setItem("agx.playground", JSON.stringify({ version: 1, value: { sample: 3, profile: "p" } }));
    const store = createPlaygroundStore();
    expect(store.readSetup()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("remembers the last result dealt with for the page load only", () => {
    const store = createPlaygroundStore();
    expect(store.seenResult()).toBeNull();
    store.markSeen("job-1");
    expect(store.seenResult()).toBe("job-1");
    expect(createPlaygroundStore().seenResult()).toBeNull(); // a reload starts afresh
    expect(sessionStorage.length).toBe(0); // nothing kept for it
  });

  it("keeps the save-as-case form for one result only", () => {
    const store = createPlaygroundStore();
    const form = { open: true, picked: "suite.yaml", caseId: "c", description: "d", saved: null };
    store.keepCaseForm("r1", form);
    expect(store.caseForm("r1")).toEqual(form);
    expect(store.caseForm("r2")).toBeNull();
  });
});
