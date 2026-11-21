// @vitest-environment node
import { describe, expect, it } from "vitest";

import { jsonTokens } from "./jsonTokens";

const classed = (value: unknown) => jsonTokens(value).flatMap((p) => (p.c ? [[p.c, p.t]] : []));

describe("jsonTokens", () => {
  it("tells keys from string values, and marks booleans, null and numbers", () => {
    expect(classed({ name: "Ann", age: -4.5, ok: true, gone: false, note: null })).toEqual([
      ["j-key", '"name"'],
      ["j-str", '"Ann"'],
      ["j-key", '"age"'],
      ["j-num", "-4.5"],
      ["j-key", '"ok"'],
      ["j-bool", "true"],
      ["j-key", '"gone"'],
      ["j-bool", "false"],
      ["j-key", '"note"'],
      ["j-null", "null"],
    ]);
  });

  it("keeps escaped quotes and words like true inside a string whole", () => {
    expect(classed(['say "true" 12'])).toEqual([["j-str", '"say \\"true\\" 12"']]);
  });

  it("joins back into exactly the indented JSON", () => {
    const value = { a: [1, { b: "x:y" }], c: "" };
    expect(
      jsonTokens(value)
        .map((p) => p.t)
        .join(""),
    ).toBe(JSON.stringify(value, null, 2));
  });
});
