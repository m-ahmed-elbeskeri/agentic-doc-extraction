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
    sessionStorage.setItem("agx.goneJobs", JSON.stringify({ version: 1, value: [7] }));
    const store = createPlaygroundStore();
    expect(store.readSetup()).toBeNull();
    expect(store.isGone("7")).toBe(false);
    expect(sessionStorage.length).toBe(0);
  });

  it("starts from the URL's own job, then keeps the one it last put there for this page load", () => {
    history.replaceState(null, "", "/#/playground?job=from-link");
    const store = createPlaygroundStore();
    expect(store.writtenJob()).toBe("from-link");
    store.markWritten("mine");
    expect(store.writtenJob()).toBe("mine");
    expect(createPlaygroundStore().writtenJob()).toBe("from-link"); // a reload starts from the URL again
    expect(sessionStorage.length).toBe(0); // nothing kept for it
    history.replaceState(null, "", "/#/");
  });

  it("keeps the save-as-case form for one result only", () => {
    const store = createPlaygroundStore();
    const form = { open: true, picked: "suite.yaml", caseId: "c", description: "d", saved: null };
    store.keepCaseForm("r1", form);
    expect(store.caseForm("r1")).toEqual(form);
    expect(store.caseForm("r2")).toBeNull();
  });
});
