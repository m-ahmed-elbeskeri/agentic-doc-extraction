// @vitest-environment node
import { describe, expect, it } from "vitest";

import { keyed, toggle } from "./lists";

describe("lists", () => {
  it("toggles an item in or out", () => {
    expect(toggle(["a"], "b")).toEqual(["a", "b"]);
    expect(toggle(["a", "b"], "a")).toEqual(["b"]);
  });

  it("keys items by content, numbering repeats", () => {
    expect(keyed(["x", "y", "x"], (s) => s).map(([key]) => key)).toEqual(["x", "y", "x#1"]);
  });
});
