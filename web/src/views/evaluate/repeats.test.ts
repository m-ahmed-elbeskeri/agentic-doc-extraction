// @vitest-environment node
import { describe, expect, it } from "vitest";

import { parseRepeats, repeatsHint } from "./repeats";

describe("parseRepeats", () => {
  it("takes a whole number from 1 to 20, spaces around it allowed", () => {
    expect(parseRepeats("1")).toBe(1);
    expect(parseRepeats(" 20 ")).toBe(20);
  });

  it.each(["", "0", "21", "-1", "2.5", "1e1", "three"])("refuses %j", (text) => {
    expect(parseRepeats(text)).toBeNull();
  });
});

describe("repeatsHint", () => {
  it("says what the runs are for, and that 1 is enough offline", () => {
    expect(repeatsHint("vlm")).toMatch(/^Each document is run this many times\. A model can answer differently/);
    expect(repeatsHint("vlm")).toMatch(
      /An offline pipeline gives the same answer every time, so 1 is enough for it\.$/,
    );
  });

  it("says plainly that the chosen pipeline is offline when it runs rules only", () => {
    expect(repeatsHint("rules")).toMatch(/This pipeline is offline \(rules, no model\).*so 1 is enough\.$/);
  });
});
