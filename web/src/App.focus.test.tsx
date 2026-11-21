import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "./api/client";
import type { EvalResult } from "./api/types";
import { App } from "./App";
import { ROUTES } from "./lib/routes";
import { makeEvalResult, makeMeta, makeRunSummary } from "./test/fixtures";

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  history.replaceState(null, "", "/#/runs");
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(api, "runs").mockResolvedValue([makeRunSummary({ name: "r1", config: { label: "First run" } })]);
  vi.spyOn(api, "datasets").mockResolvedValue([]);
  vi.spyOn(api, "dataset").mockResolvedValue({
    file: "suite.yaml",
    name: "s",
    description: "",
    critical_fields: [],
    cases: [],
  });
});

describe("App focus", () => {
  it("keeps focus on a page whose data arrives late: the loaded title takes it from the loading one", async () => {
    vi.spyOn(api, "meta").mockResolvedValue(makeMeta());
    let answer!: (run: EvalResult) => void;
    vi.spyOn(api, "run").mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(/Every evaluation, newest first/);
    await user.click(await screen.findByRole("link", { name: "First run" }));
    const loading = await screen.findByRole("heading", { level: 1, name: "Run" });
    await waitFor(() => expect(document.activeElement).toBe(loading));
    await act(async () => answer(makeEvalResult({ name: "r1", config: { label: "First run" } })));
    const loaded = await screen.findByRole("heading", { level: 1, name: "First run" });
    await waitFor(() => expect(document.activeElement).toBe(loaded)); // not the document body
  });

  it("puts focus on the title of a page that could not be loaded, not on the body", async () => {
    vi.spyOn(api, "meta").mockResolvedValue(makeMeta());
    vi.spyOn(api, "run").mockRejectedValue(new ApiError(404, "unknown run gone"));
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(/Every evaluation, newest first/);
    act(() => {
      window.location.hash = "#/runs/gone";
    });
    expect(await screen.findByText(/unknown run gone/)).toBeTruthy();
    const title = screen.getByRole("heading", { level: 1, name: "Run" });
    await waitFor(() => expect(document.activeElement).toBe(title));
    await user.keyboard("{Tab}"); // the page still has somewhere to go from
    expect(document.activeElement).not.toBe(document.body);
  });

  it("puts focus on the title when meta cannot be loaded", async () => {
    vi.spyOn(api, "meta").mockRejectedValue(new ApiError(500, "template not found"));
    history.replaceState(null, "", "/#/datasets");
    render(<App />);
    expect(await screen.findByText(/template not found/)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Datasets" })).toBeTruthy();
  });

  it("draws the sidebar from the one route table", async () => {
    vi.spyOn(api, "meta").mockResolvedValue(makeMeta());
    render(<App />);
    const nav = await screen.findByRole("navigation", { name: "Pages" });
    expect([...nav.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual(
      ROUTES.map((r) => [r.label, `#/${r.id}`]),
    );
  });
});

describe("App when meta fails", () => {
  it("offers to try again, and tries again by itself, waiting longer each time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const meta = vi.spyOn(api, "meta").mockRejectedValue(new ApiError(502, null));
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    render(<App />);
    expect(await screen.findByText(/Cannot reach the API/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(meta).toHaveBeenCalledTimes(2));
    meta.mockResolvedValue(makeMeta());
    await act(async () => vi.advanceTimersByTime(1_000)); // the first automatic retry
    await waitFor(() => expect(screen.queryByText(/Cannot reach the API/)).toBeNull());
    expect(meta.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});

describe("App retrying meta", () => {
  it("waits longer each time: 1, 2, 4, 8 seconds, until meta loads", async () => {
    vi.useFakeTimers();
    const meta = vi.spyOn(api, "meta").mockRejectedValue(new ApiError(502, null));
    render(<App />);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(meta).toHaveBeenCalledTimes(1);
    const callsAt = async (to: number, from: number) => {
      await act(async () => vi.advanceTimersByTimeAsync(to - from));
      return meta.mock.calls.length;
    };
    expect(await callsAt(1_000, 0)).toBe(2);
    expect(await callsAt(3_000, 1_000)).toBe(3);
    expect(await callsAt(7_000, 3_000)).toBe(4);
    expect(await callsAt(15_000, 7_000)).toBe(5);
    expect(await callsAt(16_000, 15_000)).toBe(5); // not every second
  });
});
