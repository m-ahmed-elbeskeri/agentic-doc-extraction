// @vitest-environment node
import { describe, expect, it } from "vitest";

import { slugify } from "./slugify";

describe("slugify", () => {
  it("keeps a-z, 0-9 and inner '-', cut to the length given and never ending in '-'", () => {
    expect(slugify("Scanned forms only", 48)).toBe("scanned-forms-only");
    expect(slugify("  --Ünïcode & symbols!! ", 48)).toBe("unicode-symbols");
    expect(slugify("Crème brûlée ﬁle", 48)).toBe("creme-brulee-file"); // the "ﬁ" ligature too
    expect(slugify(`${"a".repeat(47)} b`, 48)).toBe("a".repeat(47));
    expect(slugify("x".repeat(80), 64)).toHaveLength(64);
  });
});
