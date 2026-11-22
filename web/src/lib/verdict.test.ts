// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { passWord, TAG_TONES, verdictOf, verdictTone } from "./verdict";

describe("verdicts", () => {
  it("says whether a run passes, fails or is not gated, with a tone for each", () => {
    expect(verdictOf({ passed: true })).toBe("passes");
    expect(verdictOf({ passed: false })).toBe("fails"); // saved before `gated` was kept
    expect(verdictOf({ passed: false, gated: false })).toBe("not gated");
    expect(["passes", "fails", "not gated"].map((v) => verdictTone(v as never))).toEqual(["good", "bad", "warn"]);
    expect([passWord(true), passWord(false)]).toEqual(["passes", "fails"]);
  });

  it("has a class in styles/status.css for every tag tone but neutral", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/status.css"), "utf8");
    for (const tone of TAG_TONES.filter((t) => t !== "neutral"))
      expect(css).toMatch(new RegExp(String.raw`\.tag-${tone}\s*\{`));
  });
});
