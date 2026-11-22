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

  it("drops a kept setup that is not as this app keeps it, instead of using it", () => {
    sessionStorage.setItem("agx.playground", JSON.stringify({ version: 1, value: { sample: 3, profile: "p" } }));
    sessionStorage.setItem("agx.resultJob", JSON.stringify({ version: 1, value: 7 }));
    const store = createPlaygroundStore();
    expect(store.readSetup()).toBeNull();
    expect(store.writtenJob()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps the job it last put in the URL for the tab, and starts from the URL's own in a new tab", () => {
    history.replaceState(null, "", "/#/playground?job=from-link");
    expect(createPlaygroundStore().writtenJob()).toBe("from-link");
    const store = createPlaygroundStore();
    store.markWritten("mine");
    expect(createPlaygroundStore().writtenJob()).toBe("mine"); // a reload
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
