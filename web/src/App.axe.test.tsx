/** axe on each page, as jsdom draws it: structure (names, roles, labels, landmarks), not what
 *  needs layout (colour contrast), which the browser smoke test (e2e/) checks. Serious and
 *  critical violations fail. */
import { render, screen } from "@testing-library/react";
import axe from "axe-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./api/client";
import { App } from "./App";
import { makeDataset, makeDatasetInfo, makeEnvState, makeEvalResult, makeMeta, makeRunSummary } from "./test/fixtures";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(api, "meta").mockResolvedValue(makeMeta());
  vi.spyOn(api, "runs").mockResolvedValue([makeRunSummary()]);
  vi.spyOn(api, "run").mockResolvedValue(makeEvalResult());
  vi.spyOn(api, "datasets").mockResolvedValue([makeDatasetInfo()]);
  vi.spyOn(api, "dataset").mockResolvedValue(makeDataset());
  vi.spyOn(api, "env").mockResolvedValue(makeEnvState());
});

/** WCAG 2.5.3 (label in name), which axe checks only with layout (in the browser test): a
 *  control named by aria-label must have its visible text in that name. */
function namesHidingText(): string[] {
  // As axe compares them: letters, digits and spaces only (a "⌖" icon is not text to say).
  const norm = (t: string) =>
    t
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const visible = (el: Element): string => {
    let text = "";
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) text += n.textContent ?? "";
      else if (n instanceof Element && !n.classList.contains("sr-only") && n.getAttribute("aria-hidden") !== "true")
        text += visible(n);
    }
    return text;
  };
  return [
    ...document.querySelectorAll(
      "button[aria-label], a[aria-label], [role=tab][aria-label], [role=button][aria-label]",
    ),
  ]
    .map((el) => ({ label: norm(el.getAttribute("aria-label") ?? ""), text: norm(visible(el)) }))
    .filter(({ label, text }) => text && !label.includes(text))
    .map(({ label, text }) => `"${text}" is not in its name "${label}"`);
}

async function violations(): Promise<string[]> {
  const result = await axe.run(document.body, {
    resultTypes: ["violations"],
    rules: {
      "color-contrast": { enabled: false }, // needs layout: the browser test checks it
    },
  });
  return [
    ...result.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
    ...namesHidingText(),
  ];
}

describe("each page, by axe", () => {
  it.each([
    ["#/playground", "Playground"],
    ["#/evaluate", "Evaluate"],
    ["#/runs", "Runs"],
    ["#/datasets", "Datasets"],
    ["#/settings", "Settings"],
  ])("%s has no serious or critical violation", async (hash, title) => {
    history.replaceState(null, "", `/${hash}`);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: title });
    expect(await violations()).toEqual([]);
  });

  it("a run's page has none either", async () => {
    const run = makeEvalResult();
    history.replaceState(null, "", `/#/runs/${encodeURIComponent(run.name)}?tab=fields`);
    render(<App />);
    await screen.findByRole("tab", { name: /^Fields/ });
    expect(await violations()).toEqual([]);
  });
});
