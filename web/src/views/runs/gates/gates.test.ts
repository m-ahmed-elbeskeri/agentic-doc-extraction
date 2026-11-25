// @vitest-environment node
import { describe, expect, it } from "vitest";

import { gateWords } from "@/domain/gateWords";
import { makeEvalCase, makeRunMetrics } from "@/test/fixtures";

import { gateChecks, thresholdsOf } from "./gates";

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

  it("checks the share of fields not flagged against its bar, when the gate sets one", () => {
    const flagged = (rate: number) =>
      kase({
        thresholds: { ...LIMITS, min_not_flagged: 0.7 },
        ops: makeRunMetrics({ review: { not_flagged_rate: rate } }),
      });
    const notFlagged = (rate: number) => gateChecks(flagged(rate)).find((c) => c.name === "fields not flagged");
    expect(notFlagged(0.65)).toMatchObject({ limit: 0.7, value: 0.65, most: false, ok: false });
    expect(notFlagged(0.7)?.ok).toBe(true);
    // A run saved before the bar existed, or one that did not count it, is not checked on it.
    expect(gateChecks(kase({ thresholds: LIMITS })).some((c) => c.name === "fields not flagged")).toBe(false);
    expect(
      gateChecks(kase({ thresholds: { ...LIMITS, min_not_flagged: 0.7 }, ops: undefined })).map((c) => c.name),
    ).not.toContain("fields not flagged");
    // A null bar (the page-reading gate has none) is left out, as an absent one is.
    expect(gateWords({ ...LIMITS, min_not_flagged: null }).short).not.toContain("not flagged");
    expect(gateWords({ ...LIMITS, min_not_flagged: 0.7 })).toEqual({
      short: "F1 ≥ 95%, critical ≥ 100%, not flagged ≥ 70%, silent ≤ 0",
      full: "F1 at least 95%, critical fields at least 100%, output schema-valid, at least 70% of fields not flagged for review, at most 0 silent errors",
    });
  });

  it("checks silent errors in critical fields against their own bar, when the gate sets one", () => {
    const withBar = (n: number) =>
      kase({
        thresholds: { ...LIMITS, max_silent_errors: null, max_silent_critical: 0 },
        review_quality: { silent_errors: n, silent_critical_errors: n },
      });
    expect(gateChecks(withBar(1)).find((c) => c.name === "silent critical errors")).toMatchObject({
      limit: 0,
      value: 1,
      most: true,
      ok: false,
    });
    expect(gateChecks(withBar(0)).find((c) => c.name === "silent critical errors")?.ok).toBe(true);
    // No bar, or a run that did not count them: not checked.
    expect(gateChecks(kase({ thresholds: LIMITS })).map((c) => c.name)).not.toContain("silent critical errors");
    expect(gateWords({ ...LIMITS, max_silent_critical: 0 })).toEqual({
      short: "F1 ≥ 95%, critical ≥ 100%, silent ≤ 0, silent critical ≤ 0",
      full: "F1 at least 95%, critical fields at least 100%, output schema-valid, at most 0 silent errors, at most 0 silent errors in critical fields",
    });
  });

  it("words the limits", () => {
    expect(gateWords(LIMITS)).toEqual({
      short: "F1 ≥ 95%, critical ≥ 100%, silent ≤ 0",
      full: "F1 at least 95%, critical fields at least 100%, output schema-valid, at most 0 silent errors",
    });
  });
});
