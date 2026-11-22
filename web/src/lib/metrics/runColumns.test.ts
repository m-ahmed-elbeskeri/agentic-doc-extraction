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

  it("says which way is better", () => {
    expect(metric("f1").better).toBe("up");
    expect(metric("silent").better).toBe("down");
  });
});
