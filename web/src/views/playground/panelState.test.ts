// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { ExtractResponse, Field, Issue } from "@/api/types";
import { makeExtract, makeField, makeFieldResult, makeReport, makeRunMetrics } from "@/test/fixtures";

import { contextOf, INITIAL_VIEW, locate, openOn } from "./panelState";

const field = (path: string, page: number | null): Field => makeField({ path, page });
const issue = (path: string, severity: Issue["severity"], code = "X"): Issue => ({
  path,
  severity,
  code,
  message: "",
  agent: "",
});

const result = (fields: Field[], flagged: string[], issues: Issue[] = []): ExtractResponse => {
  const metrics = makeRunMetrics();
  const golden = makeExtract().golden!;
  return makeExtract({
    report: makeReport({
      fields,
      issues,
      metrics: { ...metrics, review: { ...metrics.review, flagged_paths: flagged } },
    }),
    golden: { ...golden, fields: [makeFieldResult({ path: "a", status: "wrong" })] },
  });
};

describe("contextOf", () => {
  it("lists each field's checks most severe first, and what was kept out", () => {
    const ctx = contextOf(result([], ["a"], [issue("a", "info"), issue("a", "error", "QUARANTINED")]));
    expect(ctx.checks.get("a")?.map((i) => i.severity)).toEqual(["error", "info"]);
    expect(ctx.quarantined.has("a")).toBe(true);
    expect(ctx.flagged.has("a")).toBe(true);
    expect(ctx.truth.get("a")?.status).toBe("wrong");
  });

  it("is empty without a result", () => {
    expect(contextOf(null).checks.size).toBe(0);
  });
});

describe("openOn", () => {
  it("opens on the page of the first flagged field that sits on a page", () => {
    const r = result([field("a", 1), field("b", null), field("c", 3)], ["b", "c"]);
    expect(openOn({ ...INITIAL_VIEW, tab: "json" }, r)).toMatchObject({
      page: 3,
      tab: "fields",
      openNote: "first page with a field to review",
    });
  });

  it("drops the old result's selection, flash and note, keeping only the scope", () => {
    const old = { ...INITIAL_VIEW, selected: "a", flash: 3, scope: "all" as const, openNote: "why", page: 4 };
    expect(openOn(old, result([field("x", 2)], []))).toEqual({ ...INITIAL_VIEW, scope: "all", page: 2 });
  });

  it("opens on the first page with values when nothing needs review", () => {
    const r = result([field("x", null), field("a", 2)], []);
    expect(openOn(INITIAL_VIEW, r)).toMatchObject({ page: 2, openNote: null });
    expect(openOn(INITIAL_VIEW, result([], [])).page).toBe(1);
  });
});

describe("locate", () => {
  const fields = [field("a", 2), field("nowhere", null)];

  it("selects a field on its page, on the Fields tab, flashing it", () => {
    const v = locate({ ...INITIAL_VIEW, tab: "issues", openNote: "why" }, fields, "a");
    expect(v).toMatchObject({ selected: "a", page: 2, tab: "fields", openNote: null, flash: 1 });
  });

  it("keeps the tab when asked, and lists every page for a field on none", () => {
    const v = locate({ ...INITIAL_VIEW, tab: "issues", page: 4 }, fields, "nowhere", true);
    expect(v).toMatchObject({ selected: "nowhere", page: 4, scope: "all", tab: "issues" });
  });

  it("clears the selection for null", () => {
    expect(locate({ ...INITIAL_VIEW, selected: "a" }, fields, null)).toMatchObject({ selected: null, flash: 0 });
  });
});
