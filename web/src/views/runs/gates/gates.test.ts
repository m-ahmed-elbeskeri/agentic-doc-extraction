// @vitest-environment node
import { describe, expect, it } from "vitest";

import { makeEvalCase } from "../../../test/fixtures";
import { gateChecks, gateWords, thresholdsOf } from "./gates";

const LIMITS = { min_f1: 0.95, min_critical_accuracy: 1, require_schema_valid: true, max_silent_errors: 0 };
const kase = (patch: Parameters<typeof makeEvalCase>[0]) =>
  makeEvalCase({ metrics: { f1: 0.9, critical_accuracy: 1 }, review_quality: { silent_errors: 1 }, ...patch });

describe("a case's recorded gate", () => {
  it("checks the case's figures against the limits its run recorded, silent errors included", () => {
    expect(gateChecks(kase({ thresholds: LIMITS })).map((c) => [c.name, c.limit, c.ok])).toEqual([
      ["F1", 0.95, false],
      ["critical fields", 1, true],
      ["silent errors", 0, false],
    ]);
  });

  it("checks no silent errors when the gate sets no limit on them", () => {
    const checks = gateChecks(kase({ thresholds: { ...LIMITS, max_silent_errors: null } }));
    expect(checks.map((c) => c.name)).toEqual(["F1", "critical fields"]);
  });

  it("has nothing to check for a case not gated, or a run that recorded no limits", () => {
    expect(gateChecks(kase({ gate: null, thresholds: LIMITS }))).toEqual([]);
    expect(gateChecks(kase({ thresholds: null }))).toEqual([]);
    expect(gateChecks(kase({ thresholds: undefined }))).toEqual([]);
    expect(thresholdsOf(kase({ thresholds: undefined }))).toBeNull();
  });

  it("words the limits", () => {
    expect(gateWords(LIMITS)).toEqual({
      short: "F1 ≥ 95%, critical ≥ 100%, silent ≤ 0",
      full: "F1 at least 95%, critical fields at least 100%, output schema-valid, at most 0 silent errors",
    });
  });
});
