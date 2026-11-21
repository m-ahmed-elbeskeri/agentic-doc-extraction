import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { EvalCase, EvalResult } from "../../../api/types";
import { makeEvalCase, makeEvalResult, makeRunMetrics } from "../../../test/fixtures";
import { SummaryTiles } from "./SummaryTiles";

const ops = makeRunMetrics({
  review: { straight_through_rate: 0.8, flagged_paths: [] },
  cost: { usd: 0.01, estimated: false },
});
/** A case with review and cost figures; `old` drops them, as runs recorded before them have none. */
const kase = (id: string, f1: number, quality = { errors: 0, errors_flagged: 0, silent: 0 }, old = false) =>
  makeEvalCase({
    id,
    passed: true,
    metrics: { f1, critical_accuracy: 1, precision: f1, recall: f1, mean_char_similarity: 1 },
    elapsed_s: 2,
    ...(old
      ? { ops: undefined, review_quality: undefined }
      : {
          ops,
          review_quality: {
            errors: quality.errors,
            errors_flagged: quality.errors_flagged,
            silent_errors: quality.silent,
            silent_error_paths: [],
          },
        }),
  });
const runOf = (...cases: EvalCase[]) => makeEvalResult({ name: "r", strategy: "rules", cases });

const tiles = (run: EvalResult, onDrill = vi.fn()) => {
  render(<SummaryTiles run={run} compare={null} onDrill={onDrill} />);
  return onDrill;
};
/** A tile by its label: the value, the line under it and its tone are inside. */
const tile = (label: string) => screen.getByText(label).closest<HTMLElement>(".metric")!;

describe("SummaryTiles", () => {
  it("says an old run's review figures were not recorded, never that it made no mistakes", () => {
    tiles(runOf(kase("a", 0.9, undefined, true)));
    const silent = tile("Silent errors");
    expect(silent.querySelector("dd")?.textContent).toBe("—");
    expect(silent.textContent).toContain("not recorded");
    expect(silent.textContent).not.toContain("no mistakes");
    expect(silent.className).not.toContain("tone-good"); // nothing to praise
    expect(tile("Fields not flagged").querySelector("dd")?.textContent).toBe("—");
  });

  it("says no mistakes, in green, when the run recorded none", () => {
    tiles(runOf(kase("a", 1)));
    const silent = tile("Silent errors");
    expect(silent.textContent).toContain("no mistakes");
    expect(silent.className).toContain("tone-good");
  });

  it("counts the flagged mistakes, and opens the mistakes from the silent errors", () => {
    const onDrill = tiles(runOf(kase("a", 0.9, { errors: 3, errors_flagged: 1, silent: 2 })));
    expect(tile("Silent errors").textContent).toContain("1 of 3 mistakes flagged");
    fireEvent.click(screen.getByRole("button", { name: /^2/ }));
    expect(onDrill).toHaveBeenCalledWith("mistakes");
    fireEvent.click(screen.getByRole("button", { name: /^80%/ }));
    expect(onDrill).toHaveBeenLastCalledWith("flagged");
  });

  it("shows the worst case against the limit its run recorded, naming it when there are several", () => {
    const limits = { min_f1: 0.95, min_critical_accuracy: 1, require_schema_valid: false, max_silent_errors: null };
    tiles(runOf(kase("first-case", 1), { ...kase("second-case", 0.9), thresholds: limits }));
    const f1 = tile("Worst-case F1");
    expect(f1.querySelector("dd")?.textContent).toBe("90.0%");
    expect(f1.className).toContain("tone-bad"); // below its gate
    expect(f1.textContent).toContain("gate 95% · Second case");
    expect(tile("Silent errors, all cases")).toBeTruthy();
  });

  it("says a worst case that was not gated is not gated, and does not mark it", () => {
    tiles(runOf({ ...kase("a", 0.5), gate: null, thresholds: null }));
    const f1 = tile("F1");
    expect(f1.textContent).toContain("not gated");
    expect(f1.className).not.toContain("tone-bad");
    expect(f1.textContent).not.toMatch(/gate \d/);
  });

  it("names no limit for an older run that did not record its limits", () => {
    tiles(runOf({ ...kase("a", 0.5), thresholds: undefined }));
    expect(tile("F1").textContent).not.toMatch(/gate [0-9]|not gated/);
  });
});
