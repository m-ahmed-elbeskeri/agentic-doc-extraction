import { describe, expect, it } from "vitest";

import { pct, usd } from "@/lib/format";
import { makeEvalCase } from "@/test/fixtures";

import { count, repeatRow, repeatsOf, spreadText, viewedRepeat } from "./repeats";

describe("repeats", () => {
  it("counts as repeated only a document run more than once", () => {
    expect(repeatsOf(makeEvalCase({ repeats: 1 }))).toBeNull();
    // An older run: no repeats, no summary.
    expect(repeatsOf(makeEvalCase({ repeats: undefined, summary: undefined }))).toBeNull();
    expect(repeatsOf(makeEvalCase({ repeats: 3 }))?.n).toBe(3);
  });

  it("writes the mean, then the lowest and highest", () => {
    expect(spreadText({ mean: 0.9, min: 0.85, max: 0.95 }, (x) => pct(x))).toBe("90.0% (85.0%–95.0%)");
    expect(spreadText({ mean: 0.0123, min: 0.01, max: 0.015 }, usd)).toBe("$0.0123 ($0.0100–$0.0150)");
    expect(spreadText({ mean: 0, min: 0, max: 0 }, count)).toBe("0 in every run");
    expect(spreadText(null, count)).toBe("—");
  });

  it("gives a count's mean one decimal only when it is a fraction", () => {
    expect(count(2)).toBe("2");
    expect(count(2 / 3)).toBe("0.7");
  });

  it("says when a run had no gate, and dashes the figures it lacks", () => {
    const r = { ...makeEvalCase().per_repeat![0]!, review_quality: undefined, cost: undefined };
    expect(repeatRow(r, false)).toMatchObject({ passed: "no gate", silent: "—", silentCritical: "—", cost: "—" });
  });
});

describe("viewedRepeat", () => {
  const c = makeEvalCase({ repeats: 3, shown_repeat: 2 });
  const at = (repeat: string) => viewedRepeat(new URLSearchParams({ repeat }), c);

  it("reads another run of the case, 1-based", () => {
    expect(at("1")).toBe(1);
    expect(at("3")).toBe(3);
  });

  it("is null for the shown run, a run the case lacks, a non-whole number, or a case run once", () => {
    for (const repeat of ["2", "0", "4", "1.5", "-1", "x", ""]) expect(at(repeat)).toBeNull();
    expect(viewedRepeat(new URLSearchParams(), c)).toBeNull();
    expect(viewedRepeat(new URLSearchParams({ repeat: "1" }), makeEvalCase({ repeats: 1 }))).toBeNull();
  });
});
