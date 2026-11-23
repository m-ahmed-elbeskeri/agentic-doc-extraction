// @vitest-environment node
import { describe, expect, it } from "vitest";

import { href, readRoute } from "./routes";

describe("readRoute", () => {
  it("splits the view, its argument and the compared run", () => {
    expect(readRoute("#/runs/app%20run?vs=b&tab=fields")).toEqual({ view: "runs", arg: "app run" });
    expect(readRoute("#/datasets/smoke.yaml")).toEqual({ view: "datasets", arg: "smoke.yaml" });
  });

  it("opens the Playground for an empty address, and marks one naming no page as unknown", () => {
    expect(readRoute("")).toEqual({ view: "playground", arg: null });
    expect(readRoute("#/")).toEqual({ view: "playground", arg: null });
    expect(readRoute("#/nowhere/x")).toEqual({ view: "playground", arg: null, unknown: "nowhere" });
  });

  it("never reads a view off an object's prototype", () => {
    for (const view of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      expect(readRoute(`#/${view}`)).toEqual({ view: "playground", arg: null, unknown: view });
    }
  });

  it("keeps a malformed argument as written instead of throwing", () => {
    expect(readRoute("#/runs/%E0")).toEqual({ view: "runs", arg: "%E0" });
    expect(readRoute("#/datasets/a%2")).toMatchObject({ arg: "a%2" });
  });
});

describe("href", () => {
  it("builds the addresses readRoute reads", () => {
    const run = href.run("a/b", "c", { tab: "fields", case: null });
    expect(run).toBe("#/runs/a%2Fb?vs=c&tab=fields");
    expect(readRoute(run)).toEqual({ view: "runs", arg: "a/b" });
    expect(href.run("x")).toBe("#/runs/x");
    expect(href.dataset("smoke.yaml")).toBe("#/datasets/smoke.yaml");
    expect(href.evaluate(null)).toBe("#/evaluate");
    expect(href.evaluate("smoke.yaml")).toBe("#/evaluate?dataset_file=smoke.yaml");
  });
});
