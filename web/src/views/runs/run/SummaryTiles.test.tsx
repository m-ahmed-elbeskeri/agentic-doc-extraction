import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { EvalCase, EvalResult } from "@/api/types";
import { makeEvalCase, makeEvalResult, makeRunMetrics } from "@/test/fixtures";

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

  it("marks the worst critical-field figure when it is below its case's gate", () => {
    const limits = { min_f1: 0.5, min_critical_accuracy: 1, require_schema_valid: false, max_silent_errors: null };
    const low = { ...kase("a", 1), thresholds: limits };
    tiles(runOf({ ...low, metrics: { ...low.metrics, critical_accuracy: 0.5 } }));
    const critical = tile("Critical fields");
    expect(critical.className).toContain("tone-bad");
    expect(critical.textContent).toContain("gate 100%");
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

describe("SummaryTiles, against B", () => {
  const against = (run: EvalResult, compare: EvalResult) =>
    render(<SummaryTiles run={run} compare={compare} onDrill={() => {}} />);

  it("shows nothing for a run with no cases", () => {
    const { container } = render(<SummaryTiles run={runOf()} compare={null} onDrill={() => {}} />);
    expect(container.innerHTML).toBe("");
  });

  it("gives each tile's change against the same case, and the run's totals, in B", () => {
    const b = { ...kase("a", 0.8, { errors: 2, errors_flagged: 0, silent: 2 }), elapsed_s: 8 };
    against(runOf(kase("a", 0.9, { errors: 1, errors_flagged: 0, silent: 1 })), runOf(b));
    expect(tile("F1").textContent).toContain("vs B 80.0%");
    expect(tile("F1").textContent).toContain("(+10.0 pts)");
    expect(tile("Critical fields").textContent).toContain("same as B");
    expect(tile("Silent errors").textContent).toContain("vs B 2");
    expect(tile("Silent errors").textContent).toContain("(−1)");
    expect(tile("Fields not flagged").textContent).toContain("same as B");
    expect(tile("Time").textContent).toContain("4.0x faster");
    expect(tile("Model cost").textContent).toContain("vs B $0.01");
  });

  it("marks the worst case's critical fields as better or worse than in B", () => {
    const withCritical = (critical: number) => {
      const c = kase("a", 0.9);
      return { ...c, metrics: { ...c.metrics, critical_accuracy: critical } };
    };
    against(runOf(withCritical(0.9)), runOf(withCritical(0.8)));
    const better = screen.getByText("(+10.0 pts)", { selector: "span" });
    expect(tile("Critical fields").contains(better)).toBe(true);
    expect(better.className).toContain("up");
    expect(tile("Critical fields").textContent).toContain("vs B 80.0%");
  });

  it("marks critical fields worse than in B in red", () => {
    const withCritical = (critical: number) => {
      const c = kase("a", 0.9);
      return { ...c, metrics: { ...c.metrics, critical_accuracy: critical } };
    };
    against(runOf(withCritical(0.8)), runOf(withCritical(1)));
    const worse = [...tile("Critical fields").querySelectorAll("span")].find((el) => el.textContent === "(−20.0 pts)");
    expect(worse?.className).toContain("down");
  });

  it("gives no change for figures B did not record, or for a case B did not run", () => {
    against(runOf(kase("a", 0.9)), runOf(kase("other", 0.5, undefined, true)));
    expect(tile("F1").textContent).not.toContain("vs B");
    expect(tile("Silent errors").textContent).not.toContain("vs B");
    expect(tile("Fields not flagged").textContent).not.toContain("vs B");
    expect(tile("Model cost").textContent).not.toContain("vs B");
  });

  it("shows the not-flagged bar of the gate, in red when the case falls below it", () => {
    const thresholds = {
      min_f1: 0.5,
      min_critical_accuracy: 0.5,
      require_schema_valid: false,
      max_silent_errors: null,
      min_not_flagged: 0.9,
    };
    tiles(runOf({ ...kase("a", 1), thresholds })); // 80% not flagged, against a 90% bar
    expect(tile("Fields not flagged").textContent).toContain("gate 90%");
    expect(tile("Fields not flagged").className).toMatch(/bad/);
  });

  it("gives no time or cost change against a B with no cases", () => {
    against(runOf(kase("a", 0.9)), runOf());
    expect(tile("Time").textContent).not.toContain("vs B");
    expect(tile("Model cost").textContent).not.toContain("vs B"); // not "vs B $0.00"
  });

  it("marks an estimated cost as estimated", () => {
    const estimated = makeRunMetrics({ cost: { usd: 0.02, estimated: true } });
    render(<SummaryTiles run={runOf({ ...kase("a", 1), ops: estimated })} compare={null} onDrill={() => {}} />);
    const cost = tile("Model cost");
    expect(cost.querySelector("dd")?.textContent).toMatch(/^≈\$/);
    expect(cost.textContent).toContain("per 1,000 docs, estimated");
  });

  it("gives time and cost for one run over the cases, and every run together for a run made several times", () => {
    const once = kase("a", 1).per_repeat![0]!;
    const thrice = {
      ...kase("a", 1),
      repeats: 3,
      per_repeat: [1, 2, 3].map((repeat) => ({ ...once, repeat, elapsed_s: 2, cost: { ...once.cost!, usd: 0.01 } })),
      summary: {
        ...kase("a", 1).summary!,
        elapsed_s: { mean: 2, min: 2, max: 2 },
        usd: { mean: 0.01, min: 0.01, max: 0.01 },
      },
    };
    tiles(runOf(thrice));
    expect(tile("Time").querySelector("dd")?.textContent).toBe("2.0s");
    expect(tile("Time").textContent).toContain("6.0s for 3 runs");
    expect(tile("Model cost").textContent).toContain("$0.0300 for 3 runs");
  });

  it("adds no every-run line for a run made once", () => {
    tiles(runOf(kase("a", 1)));
    expect(tile("Time").textContent).not.toContain(" runs");
  });
});
