import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import { makeRunSummary } from "@/test/fixtures";

import { RunsPage } from ".";
import { runDatasets, runsOn } from "./runFilter";

beforeEach(() => history.replaceState(null, "", "/#/runs"));

// Newest first, as the server lists them.
const RUNS = [
  makeRunSummary({ name: "r3", dataset_name: "smoke", created: "2026-03-01T00:00:00", config: { label: "third" } }),
  makeRunSummary({ name: "r2", dataset_name: "aj-bell", created: "2026-02-01T00:00:00", config: { label: "second" } }),
  makeRunSummary({ name: "r1", dataset_name: "smoke", created: "2026-01-01T00:00:00", config: { label: "first" } }),
];

const titles = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector("a")?.textContent);
const filter = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Dataset" });

describe("runFilter", () => {
  it("lists each dataset once, A to Z, and the one chosen even with no run on it", () => {
    expect(runDatasets(RUNS, null)).toEqual(["aj-bell", "smoke"]);
    expect(runDatasets(RUNS, "gone")).toEqual(["aj-bell", "gone", "smoke"]);
  });

  it("keeps the order it is given", () => {
    expect(runsOn(RUNS, "smoke").map((r) => r.name)).toEqual(["r3", "r1"]);
    expect(runsOn(RUNS, null)).toBe(RUNS);
  });
});

describe("Runs dataset filter", () => {
  it("filters the list newest first, keeping the choice in the address", async () => {
    vi.spyOn(api, "runs").mockResolvedValue(RUNS);
    render(<RunsPage name={null} />);
    await waitFor(() => expect(titles()).toEqual(["third", "second", "first"]));
    expect([...filter().options].map((o) => o.text)).toEqual(["All datasets", "aj-bell", "smoke"]);
    fireEvent.change(filter(), { target: { value: "smoke" } });
    expect(window.location.hash).toBe("#/runs?dataset_name=smoke");
    expect(titles()).toEqual(["third", "first"]);
    // Back returns to every dataset.
    act(() => {
      history.replaceState(null, "", "/#/runs");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(titles()).toEqual(["third", "second", "first"]);
  });

  it("opens on the dataset a link names, and says so when no run is on it", async () => {
    history.replaceState(null, "", "/#/runs?dataset_name=gone");
    vi.spyOn(api, "runs").mockResolvedValue(RUNS);
    render(<RunsPage name={null} />);
    expect(await screen.findByText("No runs on this dataset")).toBeTruthy();
    expect(filter().value).toBe("gone");
    fireEvent.click(screen.getByRole("button", { name: "Show all datasets" }));
    expect(window.location.hash).toBe("#/runs");
    expect(titles()).toHaveLength(3);
  });

  it("clears a compare tick on a run the filter hides", async () => {
    vi.spyOn(api, "runs").mockResolvedValue(RUNS);
    render(<RunsPage name={null} />);
    const tick = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Select second to compare" });
    fireEvent.click(tick);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select third to compare" }));
    expect(screen.getByRole("link", { name: "Compare" })).toBeTruthy();
    fireEvent.change(filter(), { target: { value: "smoke" } });
    expect(screen.getByText("1 run selected. Tick one more to compare.")).toBeTruthy();
    fireEvent.change(filter(), { target: { value: "" } });
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Select second to compare" }).checked).toBe(false);
  });
});

describe("Runs, when the list cannot be loaded", () => {
  it("says why, and loads it again on Try again", async () => {
    const runs = vi.spyOn(api, "runs").mockRejectedValueOnce(new Error("502 Bad Gateway")).mockResolvedValue(RUNS);
    render(<RunsPage name={null} />);
    expect(await screen.findByText("Could not load the runs: 502 Bad Gateway")).toBeTruthy();
    // The alert alone: no skeleton for good, and no "No runs" for a list that is not empty but unread.
    expect(screen.queryByText(/No evaluation runs|No runs yet/)).toBeNull();
    expect(document.querySelector(".skeleton")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() => expect(titles().length).toBeGreaterThan(0));
    expect(runs).toHaveBeenCalledTimes(2);
  });
});
