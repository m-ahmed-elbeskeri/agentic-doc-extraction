/** axe on a run's page and on the tables with their column guide open (see App.axe.test.tsx). */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import { violations } from "@/test/axe";
import { makeDataset, makeDatasetInfo, makeEnvState, makeEvalResult, makeMeta, makeRunSummary } from "@/test/fixtures";

import { App } from "./App";

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(api, "meta").mockResolvedValue(makeMeta());
  vi.spyOn(api, "runs").mockResolvedValue([makeRunSummary()]);
  vi.spyOn(api, "run").mockResolvedValue(makeEvalResult());
  vi.spyOn(api, "datasets").mockResolvedValue([makeDatasetInfo()]);
  vi.spyOn(api, "dataset").mockResolvedValue(makeDataset());
  vi.spyOn(api, "env").mockResolvedValue(makeEnvState());
});

describe("a run's page, by axe", () => {
  it("a run's page has none either", async () => {
    const run = makeEvalResult();
    history.replaceState(null, "", `/#/runs/${encodeURIComponent(run.name)}?tab=fields`);
    render(<App />);
    await screen.findByRole("tab", { name: /^Fields/ });
    expect(await violations()).toEqual([]);
  });

  it.each([
    ["the run list", "#/runs"],
    ["a run's case-by-case table", `#/runs/${encodeURIComponent(makeEvalResult().name)}?tab=metrics`],
  ])("%s has none with its column guide open", async (_, hash) => {
    history.replaceState(null, "", `/${hash}`);
    render(<App />);
    const guide = await screen.findByRole("button", { name: "What the columns mean" });
    fireEvent.click(guide);
    expect(guide.getAttribute("aria-expanded")).toBe("true");
    expect(await violations()).toEqual([]);
  });
});
