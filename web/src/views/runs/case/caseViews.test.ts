// @vitest-environment node
import { describe, expect, it } from "vitest";

import { isCaseView } from "./caseViews";

describe("isCaseView", () => {
  it("knows a case's views and nothing else", () => {
    expect(["mistakes", "changed", "page", "all"].every(isCaseView)).toBe(true);
    expect(isCaseView("nonsense")).toBe(false);
    expect(isCaseView(null)).toBe(false);
  });
});
