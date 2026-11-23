/** axe on each page, as jsdom draws it: structure (names, roles, labels, landmarks), not what
 *  needs layout (colour contrast), which the browser smoke test (e2e/) checks. The run page's
 *  checks are in App.axe.run.test.tsx, so two workers share the time. */
import { render, screen } from "@testing-library/react";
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

describe("each page, by axe", () => {
  it.each([
    ["#/playground", "Playground"],
    ["#/evaluate", "Evaluate"],
    ["#/runs", "Runs"],
    ["#/datasets", "Datasets"],
    ["#/settings", "Settings"],
  ])("%s has no moderate, serious or critical violation", async (hash, title) => {
    history.replaceState(null, "", `/${hash}`);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: title });
    expect(await violations()).toEqual([]);
  });
});
