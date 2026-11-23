// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { RunConfig, RunSummary } from "@/api/types";
import { makeRunSummary } from "@/test/fixtures";

import { estimateScope, lastRunLike, scaledTo } from "./estimate";

const run = (name: string, config: RunConfig, extra: Partial<RunSummary> = {}): RunSummary =>
  makeRunSummary({ name, dataset_name: "Scans", strategy: "rules", config, elapsed_s: 4, usd: 0, cases: [], ...extra });

describe("lastRunLike", () => {
  const offline = { file: "offline.yaml", dataset_file: "scans.yaml" };

  it("takes the newest run of the profile on the same dataset file", () => {
    const runs = [run("other-ds", { ...offline, dataset_file: "forms.yaml" }), run("b", offline), run("a", offline)];
    expect(lastRunLike(runs, "offline.yaml", "scans.yaml", "forms.yaml")?.name).toBe("b");
  });

  it("never matches by the dataset's name, nor a run with settings changed or no time", () => {
    const runs = [
      run("same-name", { ...offline, dataset_file: "copy-of-scans.yaml" }), // its dataset is named "Scans" too
      run("tuned", { ...offline, overrides: { "ocr.dpi": 300 } }),
      run("untimed", offline, { elapsed_s: 0 }),
      run("vision", { ...offline, file: "vlm.yaml" }),
    ];
    expect(lastRunLike(runs, "offline.yaml", "scans.yaml", null)).toBeNull();
  });

  it("takes a run that records no dataset as one on the default dataset", () => {
    const old = [run("old", { file: "offline.yaml" })];
    expect(lastRunLike(old, "offline.yaml", "scans.yaml", "scans.yaml")?.name).toBe("old");
    expect(lastRunLike(old, "offline.yaml", "forms.yaml", "scans.yaml")).toBeNull();
  });

  it("gives none while the runs or the dataset are loading", () => {
    expect(lastRunLike(null, "offline.yaml", "scans.yaml", null)).toBeNull();
    expect(lastRunLike([run("a", offline)], "offline.yaml", null, null)).toBeNull();
  });
});

describe("scaledTo", () => {
  const caseOf = makeRunSummary().cases[0]!;
  const ran = (n: number, usd: number | null) =>
    makeRunSummary({
      elapsed_s: 10,
      usd,
      elapsed_total_s: 10,
      usd_total: usd,
      cases: Array.from({ length: n }, (_, i) => ({ ...caseOf, id: `c${i}` })),
    });

  it("keeps the recorded figures when the run scored as many cases, or records none", () => {
    expect(scaledTo(ran(2, 0.5), 2)).toEqual({ elapsed_s: 10, usd: 0.5, scaled: false });
    expect(scaledTo(ran(0, 0.5), 5)).toEqual({ elapsed_s: 10, usd: 0.5, scaled: false });
  });

  it("scales time and cost per case to the dataset's count, keeping an unknown cost unknown", () => {
    expect(scaledTo(ran(2, 0.5), 4)).toEqual({ elapsed_s: 20, usd: 1, scaled: true });
    expect(scaledTo(ran(2, null), 1)).toEqual({ elapsed_s: 5, usd: null, scaled: true });
  });

  it("multiplies by the runs per document asked for", () => {
    expect(scaledTo(ran(2, 0.5), 2, 3)).toEqual({ elapsed_s: 30, usd: 1.5, scaled: true });
    expect(scaledTo(ran(2, 0.5), 4, 3)).toEqual({ elapsed_s: 60, usd: 3, scaled: true });
  });

  it("reads an earlier run's time and cost as one pass, whatever its runs per document", () => {
    // Run 3 times: 10 s and $0.30 a pass, 30 s and $0.90 in all.
    const thrice = { ...ran(2, 0.3), repeats: 3, elapsed_total_s: 30, usd_total: 0.9 };
    expect(scaledTo(thrice, 2, 3)).toEqual({ elapsed_s: 30, usd: 0.9, scaled: false }); // the same again: its total
    expect(scaledTo(thrice, 2)).toEqual({ elapsed_s: 10, usd: 0.3, scaled: true }); // once: one pass
    expect(scaledTo(thrice, 4, 2)).toEqual({ elapsed_s: 40, usd: 1.2, scaled: true });
    // Saved before the totals: the same count again is worked out, not quoted.
    const older = { ...ran(2, 0.3), repeats: 3, elapsed_total_s: undefined, usd_total: undefined };
    expect(scaledTo(older, 2, 3)).toMatchObject({ elapsed_s: 30, scaled: true });
    const configured = { ...ran(2, 0.6), repeats: undefined, config: { file: "vlm.yaml", repeats: 2 } };
    expect(scaledTo(configured, 2, 4)).toEqual({ elapsed_s: 40, usd: 2.4, scaled: true });
  });
});

describe("estimateScope", () => {
  it("names the cases, and the runs of each when there is more than one", () => {
    expect(estimateScope(12, 1)).toBe("12 cases");
    expect(estimateScope(12, 3)).toBe("3 runs of each of 12 cases");
    expect(estimateScope(1, 3)).toBe("3 runs of the 1 case");
  });
});
