import { describe, expect, it } from "vitest";

import type { SetupFacts } from "./setupLine";
import { setupLine } from "./setupLine";

const facts = (over: Partial<SetupFacts> = {}): SetupFacts => ({
  dataset: { name: "smoke", cases: 2 },
  datasetFailed: false,
  datasetChosen: true,
  pipeline: "Offline",
  repeats: 1,
  estimate: null,
  runs: "loaded",
  ...over,
});

describe("setupLine", () => {
  it("names the dataset and its cases, or says it is loading or failed", () => {
    expect(setupLine(facts({ runs: "loading" }))).toBe("smoke: 2 cases · Offline");
    expect(setupLine(facts({ dataset: null, runs: "loading" }))).toBe("loading the dataset · Offline");
    expect(setupLine(facts({ dataset: null, datasetFailed: true, runs: "loading" }))).toBe(
      "dataset not loaded · Offline",
    );
  });

  it("gives the last run's time and cost as recorded, or scaled to this run", () => {
    expect(setupLine(facts({ estimate: { elapsed_s: 12, usd: 0, scaled: false } }))).toMatch(
      /^smoke: 2 cases · Offline · last run of this pipeline took 12.*s and cost \$0/,
    );
    expect(setupLine(facts({ repeats: 3, estimate: { elapsed_s: 12, usd: 0, scaled: false } }))).toMatch(
      /last run of this pipeline, also 3 runs of each of 2 cases, took/,
    );
    expect(setupLine(facts({ repeats: 3, estimate: { elapsed_s: 36, usd: 0.3, scaled: true } }))).toMatch(
      /· about 36.*s and \$0\.3.* for 3 runs of each of 2 cases, by the last run of this pipeline$/,
    );
  });

  it("says why there is no estimate: no earlier run, or the runs not loaded; nothing while unknown", () => {
    expect(setupLine(facts())).toBe(
      "smoke: 2 cases · Offline · no earlier run of this pipeline to estimate time and cost from",
    );
    expect(setupLine(facts({ runs: "failed" }))).toMatch(/the earlier runs could not be loaded, so there is no time/);
    expect(setupLine(facts({ datasetChosen: false }))).toBe("smoke: 2 cases · Offline");
    // A count the box cannot run has no estimate at all.
    expect(setupLine(facts({ repeats: null, estimate: { elapsed_s: 1, usd: 0, scaled: false } }))).toBe(
      "smoke: 2 cases · Offline",
    );
  });
});
