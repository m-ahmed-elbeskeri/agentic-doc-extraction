// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { Field, FieldResult } from "../../../api/types";
import { makeField, makeFieldResult } from "../../../test/fixtures";
import { locatedMistakes, pageRows, stepFrom, unplacedMistakes } from "./casePage";

const field = (path: string, page: number | null, missing = false): Field =>
  makeField({ path, page, missing, value: "v", confidence: 1 });
const result = (path: string, status: FieldResult["status"]): FieldResult =>
  makeFieldResult({ path, status, expected: "x", predicted: "y" });

describe("locatedMistakes", () => {
  it("keeps the mistakes on a page, in the order given", () => {
    const fields = [field("a", 1), field("b", 2), field("c", null)];
    expect(locatedMistakes(fields, ["b", "c", "gone", "a"]).map((f) => f.path)).toEqual(["b", "a"]);
  });
});

describe("stepFrom", () => {
  const located = [field("a", 1), field("b", 1), field("c", 2)];

  it("steps forward and back, wrapping round", () => {
    expect(stepFrom(located, "a", 1)).toBe("b");
    expect(stepFrom(located, "c", 1)).toBe("a");
    expect(stepFrom(located, "a", -1)).toBe("c");
  });

  it("starts at the first or the last from a field that is not a mistake", () => {
    expect(stepFrom(located, null, 1)).toBe("a");
    expect(stepFrom(located, "correct.field", -1)).toBe("c");
  });

  it("goes nowhere without mistakes", () => {
    expect(stepFrom([], "a", 1)).toBeNull();
  });
});

describe("pageRows", () => {
  const fields = [field("ok", 1), field("bad", 1), field("unlabelled", 1), field("gap", 1, true), field("p2", 2)];
  const truth = new Map([
    ["ok", result("ok", "correct")],
    ["bad", result("bad", "wrong")],
    ["p2", result("p2", "wrong")],
  ]);

  it("lists the page's fields that are not correct, and those with no label", () => {
    expect(pageRows(fields, truth, 1, "issues").map((r) => r.field.path)).toEqual(["bad", "unlabelled"]);
  });

  it("lists every field on the page, but no unread area ground truth does not expect", () => {
    const rows = pageRows(fields, truth, 1, "all");
    expect(rows.map((r) => r.field.path)).toEqual(["ok", "bad", "unlabelled"]);
    expect(rows[1]?.truth?.status).toBe("wrong");
  });
});

describe("unplacedMistakes", () => {
  it("counts the mistakes with no place on any page", () => {
    const truth = [result("a", "wrong"), result("b", "missing"), result("c", "correct")];
    expect(unplacedMistakes(truth, new Map([["a", 1]]))).toBe(1);
  });
});
