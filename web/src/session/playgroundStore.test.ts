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

  it("drops a kept setup or URL state that is not as this app keeps it, instead of using it", () => {
    sessionStorage.setItem("agx.playground", JSON.stringify({ version: 1, value: { sample: 3, profile: "p" } }));
    sessionStorage.setItem("agx.resultUrl", JSON.stringify({ version: 1, value: { state: { kind: "?" }, gone: [] } }));
    const store = createPlaygroundStore();
    expect(store.readSetup()).toBeNull();
    expect(store.resultUrl()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("remembers for the tab which jobs the server no longer has", () => {
    const store = createPlaygroundStore();
    store.setResultUrl({ kind: "showing", job: "a" });
    store.markGone("b");
    const reloaded = createPlaygroundStore();
    expect(reloaded.isGone("b")).toBe(true);
    expect(reloaded.isGone("a")).toBe(false);
    expect(reloaded.resultUrl()).toEqual({ kind: "showing", job: "a" });
  });

  it("keeps the case saved from a run, for that run only", () => {
    const store = createPlaygroundStore();
    const saved = { case_id: "c", golden: "g.json", input: "c.pdf", dataset_file: "suite.yaml" };
    store.markSaved("r1", saved);
    expect(store.savedCase("r1")).toEqual(saved);
    expect(store.savedCase("r2")).toBeNull();
  });
});
