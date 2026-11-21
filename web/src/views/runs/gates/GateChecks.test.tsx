import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { makeEvalCase } from "../../../test/fixtures";
import { GateChecks } from "./GateChecks";

const LIMITS = { min_f1: 0.95, min_critical_accuracy: 1, require_schema_valid: false, max_silent_errors: 0 };
const text = (c: Parameters<typeof makeEvalCase>[0]) =>
  render(<GateChecks evalCase={makeEvalCase(c)} />).container.textContent;

describe("GateChecks", () => {
  it("gives the limits the run recorded against the case's figures, and why it failed", () => {
    expect(
      text({
        passed: false,
        thresholds: LIMITS,
        metrics: { f1: 0.9, critical_accuracy: 1 },
        review_quality: { silent_errors: 0 },
        regressions: [],
        failures: ["f1 0.900 < min_f1 0.950"],
      }),
    ).toBe(
      "Gate: F1 ≥ 95% (90.0%) · critical fields ≥ 100% (100.0%) · silent errors ≤ 0 (0) · failed: f1 0.900 < min_f1 0.950",
    );
  });

  it("says a case that was not gated is not gated", () => {
    expect(text({ gate: null, thresholds: null, passed: false, failures: [] })).toBe("not gated");
  });

  it("gives an older run's verdict and reasons only", () => {
    expect(text({ thresholds: undefined, passed: true })).toBe("passes its gate");
    expect(text({ thresholds: undefined, passed: false, failures: ["schema invalid"] })).toBe("failed: schema invalid");
  });
});
