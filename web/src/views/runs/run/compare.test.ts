// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { EvalResult, RunConfig } from "../../../api/types";
import { makeEvalResult } from "../../../test/fixtures";
import { configDiff } from "./compare";

describe("configDiff", () => {
  const result = (config: RunConfig): EvalResult => makeEvalResult({ strategy: "hybrid", config });

  it("lists only the settings that differ, as A then B", () => {
    const a = result({ name: "Cascade", model: "haiku", overrides: { "vlm.escalate_below": 0.9 } });
    const b = result({ name: "Cascade", model: "sonnet" });
    expect(configDiff(a, b)).toEqual([
      ["model", "haiku", "sonnet"],
      ["escalate below", "0.9", "default"],
    ]);
  });

  it("names two overrides with the same last part by their full keys, so neither hides the other", () => {
    const a = result({ overrides: { "ocr.threshold": 0.5, "review.threshold": 0.8 } });
    const b = result({ overrides: { "ocr.threshold": 0.6 } });
    expect(configDiff(a, b)).toEqual([
      ["ocr.threshold", "0.5", "0.6"],
      ["review.threshold", "0.8", "default"],
    ]);
  });
});
