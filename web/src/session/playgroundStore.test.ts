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
    expect(store.lastHandledResult()).toBeNull();
    store.markResultHandled("job-1");
    expect(store.lastHandledResult()).toBe("job-1");
    expect(createPlaygroundStore().lastHandledResult()).toBeNull(); // a reload starts afresh
    expect(sessionStorage.length).toBe(0); // nothing kept for it
  });

  it("keeps each result's save-as-case form for that result", () => {
    const store = createPlaygroundStore();
    const form = { open: true, picked: "suite.yaml", caseId: "c", description: "d" };
    store.keepCaseForm("r1", form);
    expect(store.caseForm("r1")).toEqual(form);
    expect(store.caseForm("r2")).toBeNull();
  });

  it("lets a save of one result end without touching another result's form being filled in", () => {
    const store = createPlaygroundStore();
    store.keepCaseForm("a", { open: true, picked: null, caseId: "a-case", description: "" });
    store.setCaseSave("a", { pending: true, saved: null, failure: null });
    const draft = { open: true, picked: "suite.yaml", caseId: "b-case", description: "typed in B" };
    store.keepCaseForm("b", draft); // the user moved on to result B
    const saved = { case_id: "a-case", golden: "g.json", input: "a.pdf", dataset_file: "app-cases.yaml" };
    store.setCaseSave("a", { pending: false, saved, failure: null }); // A's save ends now
    expect(store.caseForm("b")).toEqual(draft); // B's draft is as typed
    expect(store.caseSave("b").pending).toBe(false);
    expect(store.caseSave("a").saved).toEqual(saved);
    expect(store.caseForm("a")?.open).toBe(false); // A's form closed on its save
  });
});
