// @vitest-environment node
import { describe, expect, it } from "vitest";

import { diffParts } from "./diff";

describe("diffParts", () => {
  it("marks only the characters that differ", () => {
    expect(diffParts("Dee", "Doe")).toEqual({ before: "D", changed: "e", after: "e" });
    expect(diffParts("AB123456C", "AB12345C")).toEqual({ before: "AB12345", changed: "6", after: "C" });
  });

  it("ignores case when finding the common ends", () => {
    expect(diffParts("SMITHE", "smith")).toEqual({ before: "SMITH", changed: "E", after: "" });
  });

  it("has nothing to mark for equal, empty or shorter values", () => {
    expect(diffParts("same", "same")).toBeNull();
    expect(diffParts("", "x")).toBeNull();
    expect(diffParts("x", "")).toBeNull();
    expect(diffParts("Smith", "Smiths")).toBeNull(); // only a deletion: no characters of `value` changed
  });
});
