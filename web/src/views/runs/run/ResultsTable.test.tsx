import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { EvalCase } from "@/api/types";
import { gateWords } from "@/lib/gateWords";
import { makeEvalCase, makeEvalResult, makeRunMetrics } from "@/test/fixtures";

import { CASE_METRICS } from "./caseColumns";
import { ResultsTable } from "./ResultsTable";

/** A case with every figure; `old` drops the review and cost ones, as older runs have none. */
const kase = (id: string, f1: number, old = false) =>
  makeEvalCase({
    id,
    passed: f1 >= 0.95,
    metrics: {
      f1,
      critical_accuracy: 1,
      precision: f1,
      recall: f1,
      mean_char_similarity: 0.99,
      correct: 9,
      expected_fields: 10,
    },
    elapsed_s: 2,
    ...(old
      ? { ops: undefined, review_quality: undefined }
      : {
          ops: makeRunMetrics({
            review: { straight_through_rate: 0.8, flagged_paths: [] },
            cost: { usd: 0.01, estimated: false },
          }),
          review_quality: { errors: 1, errors_flagged: 1, silent_errors: 0, silent_error_paths: [] },
        }),
  });
const runOf = (...cases: EvalCase[]) => makeEvalResult({ name: "r", strategy: "rules", passed: true, cases });

/** The cells of the row whose first cell starts with `name`, by column heading. */
function row(name: string): Record<string, HTMLElement> {
  const headings = [...document.querySelectorAll("thead th")].map(
    (th) => (th.querySelector("button") ?? th).textContent ?? "",
  );
  const tr = [...document.querySelectorAll("tbody tr")].find((r) => r.firstElementChild?.textContent?.startsWith(name));
  const cells = [...(tr?.children ?? [])] as HTMLElement[];
  return Object.fromEntries(cells.map((td, i) => [headings[i] ?? String(i), td]));
}
const unrecorded = (cell: HTMLElement | undefined) => cell?.querySelector("[title^='Not recorded']") !== null;

describe("ResultsTable", () => {
  it("leaves the figures an old run predates as not recorded, never as zero", () => {
    render(<ResultsTable run={runOf(kase("old-case", 0.9, true))} compare={null} />);
    const cells = row("Old case");
    for (const heading of [
      "Fields not flagged",
      "Needs a person",
      "Mistakes flagged",
      "Silent errors",
      "Per 1,000 docs",
    ])
      expect(unrecorded(cells[heading]), heading).toBe(true);
    expect(cells["F1"]?.textContent).toBe("90.0%"); // what it did record is shown
    expect(cells["Silent errors"]?.className).not.toContain("tone-good");
  });

  it("totals several cases, leaving a figure out when any case lacks it", () => {
    render(<ResultsTable run={runOf(kase("new-case", 1), kase("old-case", 0.9, true))} compare={null} />);
    const all = row("All cases");
    expect(all["F1"]?.textContent).toBe("95.0%"); // the mean
    expect(all["Correct"]?.textContent).toBe("18 / 20"); // the sum
    expect(unrecorded(all["Silent errors"])).toBe(true);
    expect(row("New case")["Silent errors"]?.textContent).toBe("0");
  });

  it("marks a figure below the limit its run recorded in red, and has no totals row for one case", () => {
    const limits = { min_f1: 0.95, min_critical_accuracy: 1, require_schema_valid: false, max_silent_errors: null };
    render(<ResultsTable run={runOf({ ...kase("a", 0.9), thresholds: limits })} compare={null} />);
    expect(row("A")["F1"]?.className).toContain("tone-bad");
    expect(row("A")["Critical fields correct"]?.className).not.toContain("tone-bad");
    expect(screen.queryByText("All cases")).toBeNull();
    expect(screen.getByText("F1 ≥ 95%, critical ≥ 100%")).toBeTruthy();
  });

  it("gives a repeated case's critical mean and runs all right, in red when any run is below the minimum", () => {
    const limits = { min_f1: 0.5, min_critical_accuracy: 0.95, require_schema_valid: false, max_silent_errors: null };
    const spread = { mean: 0.9667, min: 0.9, max: 1 };
    const repeated = {
      ...kase("a", 1),
      thresholds: limits,
      repeats: 3,
      summary: { critical_accuracy: spread, all_critical_right: 2 } as EvalCase["summary"],
    };
    render(<ResultsTable run={runOf(repeated)} compare={null} />);
    const cell = row("A")["Critical fields correct"];
    expect(cell?.textContent).toBe("96.7%mean, 2/3 all right");
    expect(cell?.className).toContain("tone-bad"); // the mean clears 95%, one run (90%) does not
  });

  it("shows the change in critical fields correct against B, better in green and worse in red", () => {
    const withCritical = (id: string, critical: number) => {
      const c = kase(id, 1);
      return { ...c, metrics: { ...c.metrics, critical_accuracy: critical } };
    };
    render(
      <ResultsTable
        run={runOf(withCritical("one", 1), withCritical("two", 0.8))}
        compare={runOf(withCritical("one", 0.9), withCritical("two", 0.9))}
      />,
    );
    const better = row("One")["Critical fields correct"]?.querySelector("[title^='This run minus B']");
    expect(better?.textContent).toBe("+10.0 pts");
    expect(better?.className).toContain("up");
    const worse = row("Two")["Critical fields correct"]?.querySelector("[title^='This run minus B']");
    expect(worse?.textContent).toBe("−10.0 pts");
    expect(worse?.className).toContain("down");
  });

  it("shows no limits for an older run that did not record them, only its verdict", () => {
    render(<ResultsTable run={runOf({ ...kase("a", 0.9), thresholds: undefined, passed: false })} compare={null} />);
    expect(row("A")["Gate"]?.textContent).toBe("fails");
    expect(row("A")["F1"]?.className).not.toContain("tone-bad");
  });

  it("says a case the run held to no gate has none, rather than that it passed", () => {
    render(<ResultsTable run={runOf({ ...kase("a", 0.9), gate: null, thresholds: null })} compare={null} />);
    expect(row("A")["Gate"]?.textContent).toBe("no gate");
    expect(screen.queryByText("passes")).toBeNull();
    expect(screen.queryByText(/^F1 ≥/)).toBeNull();
    expect(row("A")["F1"]?.className).not.toContain("tone-bad");
  });
});

describe("ResultsTable, by keyboard and screen reader", () => {
  const link = (id: string) => `#/runs/r?case=${id}`;
  const traced = (id: string, f1: number) => ({ ...kase(id, f1), trace: { id, url: `https://trace.test/${id}` } });

  it("stops only on real controls: the column guide, then each case's link and trace", async () => {
    const user = userEvent.setup();
    render(<ResultsTable run={runOf(traced("a", 1), traced("b", 0.9))} compare={null} caseLink={link} />);
    const stops: string[] = [];
    for (;;) {
      await user.tab();
      if (document.activeElement === document.body) break;
      stops.push(`${document.activeElement?.tagName.toLowerCase()} ${document.activeElement?.textContent}`);
    }
    expect(stops).toEqual(["button ?What the columns mean", "a A", "a View trace", "a B", "a View trace"]);
    expect(screen.getAllByRole("columnheader").every((th) => !th.querySelector("button, [tabindex]"))).toBe(true);
  });

  it("describes each header by its line in the column guide", async () => {
    const user = userEvent.setup();
    render(<ResultsTable run={runOf(traced("a", 1))} compare={null} />);
    const f1 = CASE_METRICS.find((m) => m.key === "f1")!;
    expect(screen.getByRole("columnheader", { name: "F1", description: f1.tip })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Trace", description: /tracing tool/ })).toBeTruthy();
    expect(
      screen.getByRole("columnheader", { name: "Gate", description: /“critical” critical-field accuracy/ }),
    ).toBeTruthy();
    // Every header points at a line, and every line belongs to a header.
    const described = screen.getAllByRole("columnheader").map((th) => th.getAttribute("aria-describedby"));
    expect(described.every(Boolean)).toBe(true);
    await user.click(screen.getByRole("button", { name: "What the columns mean" }));
    expect(screen.getAllByRole("definition").map((dd) => dd.id)).toEqual(described);
    expect(screen.getAllByRole("term").map((dt) => dt.textContent)).toEqual(
      screen.getAllByRole("columnheader").map((th) => th.textContent),
    );
  });

  it("reads a case's gate in full, not only by its title", () => {
    const limits = { min_f1: 0.95, min_critical_accuracy: 1, require_schema_valid: true, max_silent_errors: 0 };
    render(<ResultsTable run={runOf({ ...kase("a", 0.9), thresholds: limits })} compare={null} />);
    const full = gateWords(limits).full;
    expect(full).toContain("output schema-valid"); // more than the short form says
    const cell = screen.getByRole("cell", { name: new RegExp(`^fails ${full}$`) });
    expect(cell.textContent).toContain("F1 ≥ 95%, critical ≥ 100%, silent ≤ 0"); // still shown short
  });
});

describe("ResultsTable, opening a case", () => {
  const link = (id: string) => `#/runs/r?tab=fields&case=${id}&view=page`;

  it("links each case's name to its pages, with the run's boxes on them", () => {
    render(<ResultsTable run={runOf(kase("a", 1), kase("b", 0.9))} compare={null} caseLink={link} />);
    expect(screen.getByRole("link", { name: "A" }).getAttribute("href")).toBe("#/runs/r?tab=fields&case=a&view=page");
    expect(within(screen.getByText("All cases").closest("tr")!).queryByRole("link")).toBeNull(); // totals: nowhere to go
  });

  it("opens a case on a double click anywhere on its row, and does nothing for the totals row", () => {
    history.replaceState(null, "", "/#/runs/r?tab=metrics");
    render(<ResultsTable run={runOf(kase("a", 1), kase("b", 0.9))} compare={null} caseLink={link} />);
    fireEvent.doubleClick(screen.getByText("All cases"));
    expect(window.location.hash).toBe("#/runs/r?tab=metrics");
    fireEvent.click(row("B")["F1"]!); // a single click selects nothing and goes nowhere
    expect(window.location.hash).toBe("#/runs/r?tab=metrics");
    fireEvent.doubleClick(row("B")["F1"]!);
    expect(window.location.hash).toBe("#/runs/r?tab=fields&case=b&view=page");
  });
});
