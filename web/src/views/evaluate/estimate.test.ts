// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { RunConfig, RunSummary } from "../../api/types";
import { makeRunSummary } from "../../test/fixtures";
import { lastRunLike, scaledTo } from "./estimate";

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
    makeRunSummary({ elapsed_s: 10, usd, cases: Array.from({ length: n }, (_, i) => ({ ...caseOf, id: `c${i}` })) });

  it("keeps the recorded figures when the run scored as many cases, or records none", () => {
    expect(scaledTo(ran(2, 0.5), 2)).toEqual({ elapsed_s: 10, usd: 0.5, scaled: false });
    expect(scaledTo(ran(0, 0.5), 5)).toEqual({ elapsed_s: 10, usd: 0.5, scaled: false });
  });

  it("scales time and cost per case to the dataset's count, keeping an unknown cost unknown", () => {
    expect(scaledTo(ran(2, 0.5), 4)).toEqual({ elapsed_s: 20, usd: 1, scaled: true });
    expect(scaledTo(ran(2, null), 1)).toEqual({ elapsed_s: 5, usd: null, scaled: true });
  });
});
