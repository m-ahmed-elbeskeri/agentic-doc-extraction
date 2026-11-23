import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { invalidate } from "@/api/cache";
import { api, ApiError } from "@/api/client";
import { queries } from "@/api/queries";
import type { EvalCase, FieldResult } from "@/api/types";
import { makeDataset, makeEvalCase, makeEvalResult, makeFieldResult, makeRunMetrics } from "@/test/fixtures";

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

  it("adds no history entries while the arrow keys move along the tabs, only for a click", async () => {
    await show();
    const push = vi.spyOn(history, "pushState");
    const summary = screen.getByRole("tab", { name: "Summary" });
    summary.focus();
    fireEvent.keyDown(summary, { key: "ArrowRight" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(selected(/^Fields/)).toBeTruthy();
    expect(window.location.hash).toContain("tab=fields");
    expect(push).not.toHaveBeenCalled(); // each step replaced the entry
    fireEvent.click(screen.getByRole("tab", { name: "Configuration" }));
    expect(push).toHaveBeenCalledTimes(1);
    await go(-1, "#/runs/r?tab=fields");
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

describe("RunDetail, loaded, when a reload fails", () => {
  it("keeps the run shown, says the reload failed, and tries again", async () => {
    await show();
    const load = vi.spyOn(api, "run").mockRejectedValueOnce(new ApiError(502, "Bad Gateway"));
    act(() => invalidate(queries.run("r").key));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Could not load this run again: .*Bad Gateway/);
    expect(screen.getByRole("tab", { name: "Summary" })).toBeTruthy(); // still the run
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(load).toHaveBeenCalledTimes(3); // the first load, the one that failed, the retry
  });
});

describe("RunDetail, the Fields tab", () => {
  it("opens on the first failing case, and switches case from the sidebar in place", async () => {
    history.replaceState(null, "", "/#/runs/r?tab=fields");
    render(<RunDetail name="r" vs={null} runs={[]} />);
    expect(await screen.findByRole("heading", { level: 2, name: "Second case" })).toBeTruthy();
    const side = screen.getByRole("complementary", { name: "Cases and sections" });
    const length = history.length;
    fireEvent.click(within(side).getByRole("tab", { name: /^First case/ }));
    expect(await screen.findByRole("heading", { level: 2, name: "First case" })).toBeTruthy();
    expect(new URLSearchParams(window.location.hash.split("?")[1]).get("case")).toBe("first-case");
    expect(history.length).toBe(length); // in place, no new entry
  });

  it("drops another run's ?repeat= on switching case, so the next case opens on its shown run", async () => {
    history.replaceState(null, "", "/#/runs/r?tab=fields&case=second-case&repeat=2");
    render(<RunDetail name="r" vs={null} runs={[]} />);
    await screen.findByRole("heading", { level: 2, name: "Second case" });
    fireEvent.click(screen.getByRole("tab", { name: /^First case/ }));
    expect(window.location.hash).toBe("#/runs/r?tab=fields&case=first-case");
  });

  it("offers Changed when comparing with another run, naming both runs", async () => {
    const before = { ...run, name: "b", cases: run.cases.map((c) => ({ ...c, fields: c.fields.slice(0, 1) })) };
    vi.spyOn(api, "run").mockImplementation((n: string) => Promise.resolve(n === "b" ? before : run));
    history.replaceState(null, "", "/#/runs/r?tab=fields&vs=b&case=second-case");
    render(<RunDetail name="r" vs="b" runs={[]} />);
    expect(await screen.findByRole("tab", { name: /^Changed/ })).toBeTruthy();
  });

  it("lists every case's figures on the case-by-case tab, each linking to its pages", async () => {
    history.replaceState(null, "", "/#/runs/r?tab=metrics");
    render(<RunDetail name="r" vs={null} runs={[]} />);
    const table = await screen.findByRole("table");
    expect(
      within(table)
        .getAllByRole("link")
        .some((a) => a.getAttribute("href")?.includes("view=page")),
    ).toBe(true);
  });
});
