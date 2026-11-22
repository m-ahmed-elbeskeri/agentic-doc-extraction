// @vitest-environment node
import { describe, expect, it } from "vitest";

import { messageOf } from "./errors";
import { cx, humanize, pct, per1000, perDoc, plural, secs, usd } from "./format";

describe("numbers", () => {
  it("formats rates, seconds and counts", () => {
    expect(pct(0.9787)).toBe("97.9%");
    expect(pct(0.9, 0)).toBe("90%");
    expect(secs(1.234)).toBe("1.2s");
    expect(secs(140.6)).toBe("141s");
    expect(secs(null)).toBe("—");
    expect(plural(1, "case")).toBe("1 case");
    expect(plural(2, "case")).toBe("2 cases");
  });

  it("prices runs, marking estimates", () => {
    expect(usd(null)).toBe("unpriced");
    expect(usd(0)).toBe("$0");
    expect(usd(0.00001)).toBe("<$0.0001");
    expect(usd(0.0145)).toBe("$0.0145");
    expect(per1000(0.0145, true)).toBe("≈$14.50");
    expect(per1000(0.1842)).toBe("$184");
    expect(per1000(0.000001)).toBe("<$0.01");
  });

  it("spreads a run's cost over its documents", () => {
    expect(perDoc(0.3, 3)).toBeCloseTo(0.1);
    expect(perDoc(0.3, 0)).toBeCloseTo(0.3);
    expect(perDoc(null, 3)).toBeNull();
  });
});

describe("helpers", () => {
  it("joins class names, skipping falsy ones", () => {
    expect(cx("a", false, null, "b", undefined)).toBe("a b");
  });

  it("turns a key into words, capitalising only the acronyms it is given", () => {
    expect(humanize("date_of_birth")).toBe("Date of birth");
    expect(humanize("born_in_uk")).toBe("Born in uk");
    expect(humanize("born_in_uk", ["UK"])).toBe("Born in UK");
    expect(humanize("hmrc_unique_ref", ["hmrc"])).toBe("HMRC unique ref");
  });

  it("says what went wrong, whatever was thrown", () => {
    expect(messageOf(new Error("boom"))).toBe("boom");
    expect(messageOf(new Error(""))).toBe("request failed");
    expect(messageOf("plain")).toBe("plain");
    expect(messageOf({ detail: "bad" })).toBe('{"detail":"bad"}');
    expect(messageOf(undefined)).toBe("request failed");
  });
});
