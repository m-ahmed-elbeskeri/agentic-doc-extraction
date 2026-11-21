// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { FieldResult } from "../../../api/types";
import { changedAgainst, mistakesFirst } from "./caseFields";

const field = (path: string, status: FieldResult["status"], critical = false): FieldResult => ({
  path,
  expected: "x",
  predicted: status === "correct" ? "x" : "y",
  status,
  similarity: 1,
  critical,
});

describe("mistakesFirst", () => {
  it("lists silent errors, then critical fields, then the rest, each in form order", () => {
    const fields = [
      field("plain1", "wrong"),
      field("ok", "correct"),
      field("crit", "missing", true),
      field("silent", "wrong"),
      field("plain2", "unexpected"),
      field("silentCrit", "wrong", true),
    ];
    const silent = new Set(["silent", "silentCrit"]);
    expect(mistakesFirst(fields, silent).map((f) => f.path)).toEqual([
      "silentCrit",
      "silent",
      "crit",
      "plain1",
      "plain2",
    ]);
  });

  it("has nothing to list for a case with every field right", () => {
    expect(mistakesFirst([field("a", "correct")], new Set())).toEqual([]);
  });
});

describe("changedAgainst", () => {
  const now = [field("a", "wrong"), field("b", "correct"), field("c", "missing")];

  it("keeps the fields whose result differs from B's, with B's beside them", () => {
    const inB = new Map([
      ["a", field("a", "correct")],
      ["b", field("b", "correct")],
      ["c", { ...field("c", "missing"), predicted: "other" }], // same result, other value: unchanged
    ]);
    expect(changedAgainst(now, inB)).toEqual([{ f: now[0], before: inB.get("a") }]);
  });

  it("counts a field B has no result for as changed, and lists nothing when not comparing", () => {
    const changed = changedAgainst(now, new Map([["a", field("a", "wrong")]]));
    expect(changed.map(({ f, before }) => [f.path, before])).toEqual([
      ["b", undefined],
      ["c", undefined],
    ]);
    expect(changedAgainst(now, undefined)).toEqual([]);
  });
});
