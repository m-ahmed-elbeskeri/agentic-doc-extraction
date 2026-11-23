// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { RunSummary } from "@/api/types";

import { mistakesFlagged } from "./figures";
import { band, RUN_METRICS, sortRuns } from "./runColumns";

type SummaryCase = RunSummary["cases"][number];
const run = (name: string, cases: Partial<SummaryCase>[], extra: Partial<RunSummary> = {}): RunSummary =>
  ({
    name,
    strategy: "rules",
    config: {},
    passed: true,
    created: name,
    elapsed_s: 2,
    usd: 0.02,
    cases,
    ...extra,
  }) as RunSummary;
const metric = (key: string) => RUN_METRICS.find((m) => m.key === key)!;

describe("band", () => {
  it("puts every mode on one quality scale", () => {
    expect(band(0.99)).toBe("good");
    expect(band(0.96)).toBeUndefined();
    expect(band(0.92)).toBe("warn");
    expect(band(0.8)).toBe("bad");
  });
});

describe("run columns", () => {
  const a = run("a", [
    { f1: 0.9, errors: 4, errors_flagged: 3, silent_errors: 1 },
    { f1: 1, errors: 0, errors_flagged: 0, silent_errors: 0 },
  ]);
  const old = run("old", [{ f1: 0.95, silent_errors: null }], { usd: null });

  it("formats each figure, or says it was not recorded", () => {
    expect(metric("f1").format(a)).toBe("90.0%");
    expect(metric("caught").format(a)).toBe("3 / 4");
    expect(metric("caught").format(old)).toBeNull();
    expect(metric("silent").format(a)).toBe("1");
    expect(metric("silent").tone?.(a)).toBe("tone-bad");
    expect(metric("per1000").format(a)).toBe("$10.00"); // $0.02 over two documents
    expect(metric("cost").format(old)).toBeNull();
  });

  it("counts flagged mistakes once, for the cell and the sort", () => {
    expect(mistakesFlagged(a)).toEqual({ flagged: 3, errors: 4 });
    expect(metric("caught").value(a)).toBe(0.75);
  });

  it("ranks a run with no mistakes first on Mistakes flagged, still showing 0 / 0", () => {
    const perfect = run("perfect", [{ f1: 1, errors: 0, errors_flagged: 0, silent_errors: 0 }]);
    expect(metric("caught").format(perfect)).toBe("0 / 0");
    expect(metric("caught").value(perfect)).toBe(1);
    // Higher is better: descending puts the perfect run first, the run without the figure last.
    expect(sortRuns([a, old, perfect], "caught", true).map((r) => r.name)).toEqual(["perfect", "a", "old"]);
  });

  it("sorts by any column, runs without the figure last", () => {
    const b = run("b", [{ f1: 0.97, silent_errors: 0 }]);
    expect(sortRuns([a, old, b], "silent", true).map((r) => r.name)).toEqual(["a", "b", "old"]);
    expect(sortRuns([a, old, b], "silent", false).map((r) => r.name)).toEqual(["b", "a", "old"]);
    expect(sortRuns([a, old, b], "created", true).map((r) => r.name)).toEqual(["old", "b", "a"]);
  });

  it("gives the worst-case F1's cases and mean as lines of detail, for the cell to read out", () => {
    const named = run("named", [
      { id: "first_form", f1: 0.9 },
      { id: "second_form", f1: 1 },
    ]);
    expect(metric("f1").detail?.(named)).toEqual(["First form: 90.0%", "Second form: 100.0%", "Mean: 95.0%"]);
    expect(metric("f1").detail?.(run("none", []))).toEqual(["Mean: not recorded"]);
    expect(metric("silent").detail).toBeUndefined(); // the cell says it all
  });

  it("gives the worst case's critical fields correct, with how many runs got them all right when repeated", () => {
    const once = run("once", [{ f1: 1 }], {
      critical_accuracy: 0.8889,
      repeats: 1,
      all_critical_right: { right: 0, of: 1 },
    });
    const thrice = run("thrice", [{ f1: 1 }], {
      critical_accuracy: 0.9444,
      repeats: 3,
      all_critical_right: { right: 2, of: 3 },
    });
    const critical = metric("critical");
    expect(critical.label).toBe("Critical fields correct");
    expect(critical.format(once)).toBe("88.9%");
    expect(critical.sub?.(once)).toBeNull(); // run once: nothing to count
    expect(critical.format(thrice)).toBe("94.4%");
    expect(critical.sub?.(thrice)).toBe("all right in 2 of 3 runs");
    // A run listed before the figure existed: not recorded, and no line under it.
    expect(critical.format(old)).toBeNull();
    expect(critical.value(old)).toBeNull();
    expect(critical.sub?.(old)).toBeNull();
    expect(critical.tip).toMatch(/^Share of the fields matching the dataset's critical-field patterns/);
    expect(critical.tip).toContain("lowest of any case");
    expect(critical.tip).toContain("runs that got every critical field right");
  });

  it("sorts by critical fields correct, the percentage, runs without it last", () => {
    const low = run("low", [{ f1: 1 }], {
      critical_accuracy: 0.5,
      repeats: 3,
      all_critical_right: { right: 3, of: 3 },
    });
    const high = run("high", [{ f1: 1 }], { critical_accuracy: 1 });
    expect(sortRuns([low, old, high], "critical", true).map((r) => r.name)).toEqual(["high", "low", "old"]);
    expect(sortRuns([low, old, high], "critical", false).map((r) => r.name)).toEqual(["low", "high", "old"]);
  });

  it("says which way is better", () => {
    expect(metric("f1").better).toBe("up");
    expect(metric("silent").better).toBe("down");
    expect(metric("critical").better).toBe("up");
  });
});

describe("time and cost of a run made several times", () => {
  it("shows one run over the dataset, and every run together under it", () => {
    const tenTimes = run("ten", [{ f1: 1, silent_errors: 0 }], {
      repeats: 10,
      elapsed_s: 5,
      elapsed_total_s: 50,
      usd: 0.056,
      usd_total: 0.56,
    });
    expect(metric("time").format(tenTimes)).toBe("5.0s");
    expect(metric("time").sub?.(tenTimes)).toBe("50.0s for 10 runs");
    expect(metric("cost").format(tenTimes)).toBe("$0.0560");
    expect(metric("cost").sub?.(tenTimes)).toBe("$0.5600 for 10 runs");
    expect(metric("cost").sub?.({ ...tenTimes, usd_estimated: true })).toBe("≈$0.5600 for 10 runs");
    expect(metric("time").tip).toContain("one run over the dataset");
  });

  it("adds no line for a run made once, or one saved before the totals", () => {
    const once = run("once", [{ f1: 1, silent_errors: 0 }], { repeats: 1, elapsed_total_s: 2, usd_total: 0.02 });
    expect(metric("time").sub?.(once)).toBeNull();
    expect(metric("cost").sub?.(once)).toBeNull();
    const older = run("older", [{ f1: 1, silent_errors: 0 }], { repeats: 3 });
    expect(metric("time").sub?.(older)).toBeNull();
    expect(metric("cost").sub?.(older)).toBeNull();
  });
});
