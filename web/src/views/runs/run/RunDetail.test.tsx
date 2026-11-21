import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../../api/client";
import type { EvalCase, FieldResult } from "../../../api/types";
import { makeDataset, makeEvalCase, makeEvalResult, makeFieldResult, makeRunMetrics } from "../../../test/fixtures";
import { RunDetail } from "./RunDetail";

const field = (path: string, status: FieldResult["status"]): FieldResult =>
  makeFieldResult({
    path,
    expected: "x",
    predicted: status === "correct" ? "x" : "y",
    status,
    similarity: 1,
    critical: false,
  });

const evalCase = (id: string, statuses: FieldResult["status"][], passed: boolean): EvalCase =>
  makeEvalCase({
    id,
    input: `${id}.pdf`,
    strategy: "rules",
    passed,
    failures: passed ? [] : ["f1"],
    regressions: [],
    metrics: { f1: passed ? 1 : 0.5, critical_accuracy: 1, correct: 1, wrong: 1, missing: 0, unexpected: 0 },
    fields: statuses.map((s, i) => field(`donor_details.f${i}`, s)),
    ops: makeRunMetrics({ review: { straight_through_rate: 0.5, flagged_paths: [] }, cost: { usd: 0 } }),
    review_quality: { errors: 1, errors_flagged: 0, silent_errors: 1, silent_error_paths: [] },
  });

const run = makeEvalResult({
  name: "r",
  dataset_name: "suite",
  strategy: "rules",
  passed: false,
  config: {},
  cases: [evalCase("first-case", ["correct"], true), evalCase("second-case", ["wrong", "correct"], false)],
});

beforeEach(() => {
  history.replaceState(null, "", "/#/runs/r");
  vi.spyOn(api, "run").mockResolvedValue(run);
  vi.spyOn(api, "dataset").mockResolvedValue(makeDataset({ cases: [] }));
});

const show = async () => {
  render(<RunDetail name="r" vs={null} runs={[]} />);
  await screen.findByRole("tab", { name: "Summary" });
};
const selected = (name: RegExp) => screen.getByRole("tab", { name, selected: true });
/** Back or Forward, as the browser does it: the URL changes and popstate follows. */
const go = async (step: -1 | 1, expected: string) => {
  act(() => history.go(step));
  await waitFor(() => expect(window.location.hash).toBe(expected));
};

describe("RunDetail and the address", () => {
  it("points only the selected tab at its panel, the one panel drawn", async () => {
    await show();
    const controlled = screen.getAllByRole("tab").filter((t) => t.hasAttribute("aria-controls"));
    expect(controlled).toEqual([selected(/^Summary/)]);
    expect(document.getElementById(controlled[0]!.getAttribute("aria-controls")!)?.getAttribute("role")).toBe(
      "tabpanel",
    );
  });

  it("adds a history entry for a tab, so Back returns to the previous one", async () => {
    await show();
    fireEvent.click(screen.getByRole("tab", { name: /^Fields/ }));
    expect(selected(/^Fields/)).toBeTruthy();
    await go(-1, "#/runs/r");
    await waitFor(() => expect(selected(/^Summary/)).toBeTruthy());
  });

  it("opens a failing case from the Summary as a new entry, but switches case on the Fields tab in place", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Second case" })); // the Summary's failing case
    expect(window.location.hash).toBe("#/runs/r?case=second-case&tab=fields");
    fireEvent.click(screen.getByRole("tab", { name: /^First case/ }));
    expect(window.location.hash).toBe("#/runs/r?case=first-case&tab=fields");
    expect(screen.getByRole("heading", { name: "First case" })).toBeTruthy();
    // One entry for both: Back leaves the Fields tab rather than returning to the second case.
    await go(-1, "#/runs/r");
  });

  it("drills from a summary tile into the Fields tab on the view asked for; Back returns", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: /^50%/ })); // Fields not flagged
    expect(selected(/^Fields/)).toBeTruthy();
    expect(selected(/^All fields/)).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /sent for review only/ })).toHaveProperty("checked", true);
    await go(-1, "#/runs/r");
    await waitFor(() => expect(selected(/^Summary/)).toBeTruthy());
  });

  it("keeps a changed view in its history entry: Back from another tab lands on it", async () => {
    await show();
    fireEvent.click(screen.getByRole("tab", { name: /^Fields/ }));
    expect(selected(/^Mistakes/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /^All fields/ })); // replaces: too fine to step through
    fireEvent.click(screen.getByRole("tab", { name: "Configuration" }));
    await go(-1, "#/runs/r?tab=fields&case=second-case&view=all");
    await waitFor(() => expect(selected(/^All fields/)).toBeTruthy());
    await go(-1, "#/runs/r");
    await waitFor(() => expect(selected(/^Summary/)).toBeTruthy());
  });

  it("follows a link to another view of the case shown, and Back after it", async () => {
    history.replaceState(null, "", "/#/runs/r?tab=fields&view=mistakes");
    await show();
    expect(selected(/^Mistakes/)).toBeTruthy();
    act(() => {
      window.location.hash = "#/runs/r?tab=fields&view=all";
    });
    await waitFor(() => expect(selected(/^All fields/)).toBeTruthy());
    await go(-1, "#/runs/r?tab=fields&view=mistakes");
    await waitFor(() => expect(selected(/^Mistakes/)).toBeTruthy());
  });
});

describe("RunDetail layout", () => {
  it("keeps the case list, views and sections in a sidebar on the right, on the Fields tab only", async () => {
    history.replaceState(null, "", "/#/runs/r?tab=fields&case=second-case");
    render(<RunDetail name="r" vs={null} runs={[]} />);
    const side = await screen.findByRole("complementary", { name: "Cases and sections" });
    expect(within(side).getByRole("tablist", { name: /Case/ })).toBeTruthy();
    // The case's views too, and nothing of the run nav is left in the main column.
    expect(
      within(side)
        .getAllByRole("tab")
        .some((t) => /^Mistakes/.test(t.textContent ?? "")),
    ).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Summary" }));
    expect(screen.queryByRole("complementary", { name: "Cases and sections" })).toBeNull();
  });

  it("opens the Summary on the verdict and how the run was made, which no other tab repeats", async () => {
    await show();
    const summary = within(screen.getByRole("tabpanel"));
    // The failing case, first thing: its name opens it.
    expect(summary.getByRole("button", { name: "Second case" }).parentElement?.textContent).toMatch(/^Second case: /);
    expect(within(screen.getByRole("banner")).queryByText(/^Second case/)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Fields/ }));
    expect(screen.queryByText(/^Second case: /)).toBeNull();
  });
});
