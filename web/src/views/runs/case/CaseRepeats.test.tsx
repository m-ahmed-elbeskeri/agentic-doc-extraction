import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import type { EvalCase, RepeatResult, RepeatSummary } from "@/api/types";
import { violations } from "@/test/axe";
import { makeEvalCase, makeRunCase } from "@/test/fixtures";

import { CaseReport } from "./CaseReport";

const base = makeEvalCase();
const recordedRepeat = base.per_repeat![0]!;

// One run's figures; the rest copied from the recorded repeat.
const run = (repeat: number, f1: number, silent: number, usd: number, passed: boolean): RepeatResult => ({
  ...recordedRepeat,
  repeat,
  passed,
  metrics: { ...recordedRepeat.metrics, f1, critical_accuracy: f1 === 1 ? 1 : 0.5 },
  review_quality: { ...recordedRepeat.review_quality!, silent_errors: silent, silent_critical_errors: 0 },
  cost: { ...recordedRepeat.cost!, usd },
  elapsed_s: 10 + repeat,
});

const summary: RepeatSummary = {
  f1: { mean: 0.9, min: 0.8, max: 1 },
  critical_accuracy: { mean: 2 / 3, min: 0.5, max: 1 },
  silent_errors: { mean: 2 / 3, min: 0, max: 1 },
  silent_critical_errors: { mean: 0, min: 0, max: 0 },
  not_flagged: { mean: 0.8, min: 0.75, max: 0.85 },
  usd: { mean: 0.02, min: 0.01, max: 0.03 },
  elapsed_s: { mean: 12, min: 11, max: 13 },
  all_critical_right: 1,
  passed: 2,
  identical: false,
};

// Three runs; run 2 is the worst, so it is the one whose fields the case carries.
const repeated = (over: Partial<EvalCase> = {}): EvalCase =>
  makeEvalCase({
    repeats: 3,
    shown_repeat: 2,
    per_repeat: [run(1, 1, 0, 0.01, true), run(2, 0.8, 1, 0.03, false), run(3, 0.9, 1, 0.02, true)],
    summary,
    ...over,
  });

const show = (evalCase: EvalCase) => {
  const slot = document.body.appendChild(document.createElement("div")); // the sidebar's slot
  render(<CaseReport run="r" evalCase={evalCase} titles={null} navSlot={slot} />);
  return slot;
};
const section = () => screen.getByRole("region", { name: "Runs of this document" });

describe("CaseReport, a document run several times", () => {
  beforeEach(() => history.replaceState(null, "", "/#/runs/r?case=a"));

  it("shows no runs section for a document run once, or a run saved before repeats", () => {
    show(makeEvalCase({ repeats: 1 }));
    expect(screen.queryByRole("heading", { name: "Runs of this document" })).toBeNull();
    show(makeEvalCase({ repeats: undefined, shown_repeat: undefined, per_repeat: undefined, summary: undefined }));
    expect(screen.queryByRole("heading", { name: "Runs of this document" })).toBeNull();
  });

  it("gives each figure's mean with its lowest and highest", () => {
    show(repeated());
    const s = within(section());
    expect(s.getByRole("heading", { level: 3, name: "Runs of this document" })).toBeTruthy();
    // Each figure is a term (dt) and its value (dd) in the list.
    const figure = (label: string) => s.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(figure("F1")).toBe("90.0% (80.0%–100.0%)");
    expect(figure("Critical fields right")).toBe("66.7% (50.0%–100.0%)");
    expect(figure("Silent errors")).toBe("0.7 (0–1)");
    expect(figure("Silent errors in critical fields")).toBe("0 in every run");
    expect(figure("Fields not flagged")).toBe("80.0% (75.0%–85.0%)");
    expect(figure("Cost")).toBe("$0.0200 ($0.0100–$0.0300)");
    expect(figure("Time")).toBe("12.0s (11.0s–13.0s)");
  });

  it("says in how many runs it was right and passed, and which run is shown", () => {
    show(repeated());
    const s = within(section());
    expect(s.getByText("Every critical field right in 1 of 3 runs.")).toBeTruthy();
    expect(s.getByText("Passed its gate in 2 of 3 runs.")).toBeTruthy();
    expect(
      s.getByText("Shown below: run 2 of 3, the worst. Pick a run in the table to see what it read."),
    ).toBeTruthy();
    expect(s.getByText("The runs did not all read the same values.")).toBeTruthy();
  });

  it("says when every run read the same values, and leaves out the pass count with no gate", () => {
    show(repeated({ summary: { ...summary, identical: true }, gate: null }));
    const s = within(section());
    expect(s.getByText("All 3 runs read the same values.")).toBeTruthy();
    expect(s.queryByText(/Passed its gate/)).toBeNull();
  });

  it("lists each run in a named table, the shown one marked in words", () => {
    show(repeated());
    const table = within(section()).getByRole("table", { name: "Each run of this document" });
    const rows = within(table).getAllByRole("row").slice(1); // after the header
    expect(rows.map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
      "Run 1",
      "Run 2 (the worst, shown below)",
      "Run 3",
    ]);
    const cells = (i: number) =>
      within(rows[i]!)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(cells(1)).toEqual(["no", "80.0%", "50.0%", "1", "0", "$0.0300", "12.0s"]);
    expect(within(section()).queryByText(/Only the shown run/)).toBeNull();
  });

  it("links each run to its report on this page, the shown run's link without ?repeat", () => {
    history.replaceState(null, "", "/#/runs/r?vs=b&case=a&view=all");
    show(repeated());
    const link = (n: number) => within(section()).getByRole("link", { name: `Run ${n}` });
    // The rest of the URL (B, the view) is kept, so coming back lands where it was.
    expect(link(1).getAttribute("href")).toBe("#/runs/r?vs=b&case=a&view=all&repeat=1");
    expect(link(2).getAttribute("href")).toBe("#/runs/r?vs=b&case=a&view=all");
    expect(link(3).getAttribute("href")).toBe("#/runs/r?vs=b&case=a&view=all&repeat=3");
    expect(link(2).getAttribute("aria-current")).toBe("true");
    expect(link(1).getAttribute("aria-current")).toBeNull();
  });

  it("opens another run from its row, says which, and goes back to the shown run by link or Back", async () => {
    vi.spyOn(api, "runCase").mockResolvedValue(makeRunCase());
    show(repeated());
    expect(screen.getByRole("heading", { name: "Field map" })).toBeTruthy();
    fireEvent.click(within(section()).getByRole("link", { name: "Run 3" }));
    const viewing = await screen.findByRole("region", { name: "Viewing run 3 of 3" });
    expect(window.location.hash).toBe("#/runs/r?case=a&repeat=3");
    expect(viewing.textContent).toMatch(/scored for the shown run only \(run 2, the worst\)/);
    expect(within(section()).getByText("Shown below: run 3 of 3. The report opens on run 2, the worst.")).toBeTruthy();
    expect(within(section()).getByRole("link", { name: "Run 3" }).getAttribute("aria-current")).toBe("true");
    // Only the shown run is scored: its field map, view tabs and tables are put away.
    expect(screen.queryByRole("heading", { name: "Field map" })).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(await screen.findByRole("heading", { name: /^Page \d+, run 3$/ })).toBeTruthy();
    expect(api.runCase).toHaveBeenCalledWith({ run: "r", caseId: base.id, repeat: 3 }, expect.anything());

    const back = within(viewing).getByRole("link", { name: "Back to run 2, the shown run" });
    expect(back.getAttribute("href")).toBe("#/runs/r?case=a");
    fireEvent.click(back);
    await waitFor(() => expect(screen.queryByRole("region", { name: /Viewing run/ })).toBeNull());
    expect(screen.getByRole("heading", { name: "Field map" })).toBeTruthy();

    // The browser's Back steps to run 3 again, and Back once more to the shown run.
    history.back();
    expect(await screen.findByRole("region", { name: "Viewing run 3 of 3" })).toBeTruthy();
    history.back();
    await waitFor(() => expect(screen.queryByRole("region", { name: /Viewing run/ })).toBeNull());
  });

  it("opens on the run a link names, and on the shown run for a repeat it does not have", () => {
    vi.spyOn(api, "runCase").mockResolvedValue(makeRunCase());
    history.replaceState(null, "", "/#/runs/r?case=a&repeat=1");
    show(repeated());
    expect(screen.getByRole("region", { name: "Viewing run 1 of 3" })).toBeTruthy();
    cleanup(); // the report above, before each of the ones below
    for (const repeat of ["4", "0", "2", "x"]) {
      history.replaceState(null, "", `/#/runs/r?case=a&repeat=${repeat}`);
      const { unmount } = render(
        <CaseReport run="r" evalCase={repeated()} titles={null} navSlot={document.createElement("div")} />,
      );
      expect(screen.queryByRole("region", { name: /Viewing run/ })).toBeNull();
      unmount();
    }
  });

  it("has no axe violations", async () => {
    const slot = show(repeated());
    expect(await violations()).toEqual([]);
    slot.remove();
  });
});

describe("CaseReport opened on another run (?repeat=2)", () => {
  it("names the run in view, draws what it read unscored, and links back to the shown run", async () => {
    vi.spyOn(api, "runCase").mockResolvedValue(makeRunCase());
    history.replaceState(null, "", "/#/runs/r?case=a&view=all&repeat=2");
    show(repeated({ shown_repeat: 1 }));
    const viewing = screen.getByRole("region", { name: "Viewing run 2 of 3" });
    expect(viewing.textContent).toMatch(/The pages show what run 2 read/);
    expect(viewing.textContent).toMatch(/scored for the shown run only \(run 1, the worst\)/);
    const back = within(viewing).getByRole("link", { name: "Back to run 1, the shown run" });
    expect(back.getAttribute("href")).toBe("#/runs/r?case=a&view=all");
    expect(screen.queryByRole("heading", { name: "Field map" })).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(await within(viewing).findByRole("heading", { name: /^Page \d+, run 2$/ })).toBeTruthy();
    expect(api.runCase).toHaveBeenCalledWith({ run: "r", caseId: base.id, repeat: 2 }, expect.anything());
  });
});
