// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { Field, Issue } from "@/api/types";
import { makeField, makeFieldResult, makeReport } from "@/test/fixtures";

import { boxLook, bySection, bySeverity, flaggedPaths, quarantinedPaths, withGaps } from "./fields";
import { makeLabels } from "./labels";

const field = (path: string, page: number, y: number): Field =>
  makeField({
    path,
    value: "x",
    raw: null,
    confidence: 1,
    source: "rules_extractor",
    page,
    bbox: [0.1, y, 0.2, y + 0.01],
    kind: "",
    notes: [],
    missing: undefined,
  });

const issue = (path: string | null, code: string, severity: Issue["severity"] = "warning"): Issue => ({
  path,
  code,
  severity,
  message: "",
  agent: "validation",
});

describe("withGaps", () => {
  const report = makeReport({
    fields: [field("b", 2, 0.1), field("a", 1, 0.5)],
    issues: [issue("flagged.gap", "LOW_CONFIDENCE")],
    unread: [
      { path: "flagged.gap", page: 1, bbox: [0.1, 0.2, 0.2, 0.21] },
      { path: "expected.gap", page: 1, bbox: [0.1, 0.9, 0.2, 0.91] },
      { path: "ignored.gap", page: 1, bbox: [0.1, 0.3, 0.2, 0.31] },
    ],
  });
  const truth = [makeFieldResult({ path: "expected.gap", status: "missing" })];

  it("adds the unread boxes worth showing, in reading order", () => {
    const out = withGaps(report, truth);
    expect(out.map((f) => f.path)).toEqual(["flagged.gap", "a", "expected.gap", "b"]);
    expect(out.find((f) => f.path === "expected.gap")?.missing).toBe(true);
  });
});

describe("quarantinedPaths", () => {
  it("collects the fields a check kept out of the output", () => {
    const issues = [issue("a.b", "QUARANTINED"), issue("c", "LOW_CONFIDENCE"), issue(null, "QUARANTINED")];
    expect([...quarantinedPaths(issues)]).toEqual(["a.b"]);
    expect(quarantinedPaths(undefined).size).toBe(0);
  });
});

describe("flaggedPaths", () => {
  const review = { flagged_paths: ["a", "no.label", "b"] };

  it("is every field a check sent for review", () => {
    expect([...flaggedPaths(review)]).toEqual(["a", "no.label", "b"]);
    expect(flaggedPaths(undefined).size).toBe(0);
    expect(flaggedPaths({}).size).toBe(0); // runs recorded before review metrics
  });

  it("keeps only the scored fields when given ground truth's results", () => {
    expect([...flaggedPaths(review, [{ path: "b" }, { path: "a" }, { path: "c" }])]).toEqual(["a", "b"]);
  });
});

describe("bySection", () => {
  it("makes one group per record, in form order", () => {
    const { groupOf } = makeLabels({
      groups: { "trustee_details[0]": "Trustee 1", "trustee_details[1]": "Trustee 2" },
    });
    const paths = ["donor_details.surname", "trustee_details[0].surname", "trustee_details[1].surname"];
    const groups = bySection(
      paths.map((path) => ({ path })),
      groupOf,
    );
    expect(groups.map(([name, fs]) => [name, fs.length])).toEqual([
      ["Donor details", 1],
      ["Trustee 1", 1],
      ["Trustee 2", 1],
    ]);
  });
});

describe("bySeverity", () => {
  it("puts errors first, then warnings, then notes, keeping ties in order", () => {
    const checks = [
      { severity: "info", id: 1 },
      { severity: "error", id: 2 },
      { severity: "warning", id: 3 },
      { severity: "error", id: 4 },
    ] as const;
    expect([...checks].sort(bySeverity).map((c) => c.id)).toEqual([2, 4, 3, 1]);
  });
});

describe("boxLook", () => {
  const read = (confidence: number) => ({ missing: false, confidence });
  it("marks nothing read first, then the result against ground truth, then the confidence", () => {
    expect(boxLook({ missing: true, confidence: 0.99 }, { status: "correct" })).toBe("box-missing");
    expect(boxLook(read(0.99), { status: "wrong" })).toBe("box-wrong");
    expect(boxLook(read(0.1), { status: "missing" })).toBe("box-wrong");
    expect(boxLook(read(0.1), { status: "correct" })).toBe("box-ok");
    expect(boxLook(read(0.99), undefined)).toBe("box-high");
    expect(boxLook(read(0), undefined)).toBe("box-low");
  });
});
