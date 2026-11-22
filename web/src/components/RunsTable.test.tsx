import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { RunSummary } from "@/api/types";

import { RunsTable } from "./RunsTable";

const run = (name: string, created: string, silent: number | null, f1 = 0.9): RunSummary => ({
  baseline: false,
  name,
  strategy: "rules",
  config: { label: name },
  passed: true,
  created,
  elapsed_s: 1,
  usd: 0,
  cases: [
    {
      id: "c",
      f1,
      critical_accuracy: 1,
      elapsed_s: 1,
      usd: 0,
      silent_errors: silent,
      trace_url: null,
      straight_through: 0.8,
      errors: 1,
      errors_flagged: 1,
    },
  ],
});

const order = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector("a")?.textContent);

describe("RunsTable", () => {
  const runs = [
    run("old", "2026-01-01T00:00:00", 2),
    run("new", "2026-03-01T00:00:00", null),
    run("mid", "2026-02-01T00:00:00", 0),
  ];

  it("opens the first run ticked as A, compared with the second as B, and can swap them", async () => {
    const user = userEvent.setup();
    render(<RunsTable runs={runs} empty="none" />);
    await user.click(screen.getByRole("checkbox", { name: "Select old to compare" }));
    await user.click(screen.getByRole("checkbox", { name: "Select new to compare" }));
    expect(screen.getByText(/compared with/).textContent).toBe("Open old (A, ticked first) compared with new (B).");
    expect(screen.getByRole("link", { name: "Compare" }).getAttribute("href")).toBe("#/runs/old?vs=new");
    await user.click(screen.getByRole("button", { name: "Swap A and B" }));
    expect(screen.getByRole("link", { name: "Compare" }).getAttribute("href")).toBe("#/runs/new?vs=old");
  });

  it("lists the newest run first", () => {
    render(<RunsTable runs={runs} empty="none" />);
    expect(order()).toEqual(["new", "mid", "old"]);
  });

  it("sorts by a column, keeping runs without the figure last either way", () => {
    render(<RunsTable runs={runs} empty="none" />);
    fireEvent.click(screen.getByRole("button", { name: /Silent errors/ }));
    expect(order()).toEqual(["old", "mid", "new"]); // most first; "new" recorded none
    fireEvent.click(screen.getByRole("button", { name: /Silent errors/ }));
    expect(order()).toEqual(["mid", "old", "new"]);
  });

  it("gives each run's verdict: passes, fails, or not gated when a case had no gate", () => {
    render(
      <RunsTable
        runs={[
          run("a", "2026-01-03T00:00:00", 0),
          { ...run("b", "2026-01-02T00:00:00", 0), passed: false, gated: true },
          { ...run("c", "2026-01-01T00:00:00", 0), passed: false, gated: false },
        ]}
        empty="none"
      />,
    );
    const verdicts = screen
      .getAllByRole("row")
      .slice(1)
      .map((r) => r.lastElementChild?.textContent);
    expect(verdicts).toEqual(["passes", "fails", "not gated"]);
  });

  it("says so when there are no runs", () => {
    render(<RunsTable runs={[]} empty="Run an evaluation first." />);
    expect(screen.getByText("Run an evaluation first.")).toBeTruthy();
  });
});
