import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { EvalResult } from "@/api/types";
import { makeEvalCase, makeEvalResult } from "@/test/fixtures";

import { RunVerdict } from "./RunVerdict";

const passing = (id: string) =>
  makeEvalCase({ id, passed: true, failures: [], metrics: { f1: 1, critical_accuracy: 1 } });
const run = makeEvalResult({ name: "r", strategy: "rules", passed: true, config: {}, cases: [passing("a")] });

function show(r: EvalResult, extra: { silent?: number | null; created?: string } = {}) {
  const onCase = vi.fn();
  const onConfig = vi.fn();
  render(
    <RunVerdict run={r} silent={extra.silent ?? null} created={extra.created} onCase={onCase} onConfig={onConfig} />,
  );
  return { onCase, onConfig };
}

describe("RunVerdict, the verdict line", () => {
  it("gives every case of a passing run, one after another", () => {
    show({ ...run, cases: [passing("a"), passing("b")] });
    const line = screen.getByText(/^A:/).parentElement!;
    expect(line.textContent).toMatch(/^A: .*; B: /);
  });

  it("names every failing case, each a link to it, and only those", () => {
    const failing = (id: string) => makeEvalCase({ id, passed: false, failures: ["f1 0.900 < min_f1 0.950"] });
    const { onCase } = show({ ...run, passed: false, cases: [failing("a"), passing("b"), failing("c")] });
    expect(screen.getByRole("button", { name: "A" }).parentElement!.parentElement!.textContent).toMatch(/; C: /);
    expect(screen.queryByRole("button", { name: "B" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "C" }));
    expect(onCase).toHaveBeenCalledWith("c");
  });

  it("says nothing of silent errors when the run had none, or did not record them", () => {
    show(run, { silent: 0 });
    expect(screen.queryByText(/listed first under Mistakes/)).toBeNull();
  });
});

describe("RunVerdict, how the run was made", () => {
  it("adds the method when the pipeline's name does not say it, with the model's effort and the date", () => {
    show(
      { ...run, config: { name: "Nightly", strategy: "hybrid", model: "m-1", effort: "high" } },
      { created: "today" },
    );
    expect(screen.getByText("Nightly (Hybrid)")).toBeTruthy();
    expect(screen.getByText("m-1").parentElement!.textContent).toBe("Model m-1, effort high");
    expect(screen.getByText("today")).toBeTruthy();
  });

  it("falls back to the run's own method when it recorded no config, and offers no config link", () => {
    show({ ...run, config: undefined });
    expect(screen.getByText("Offline")).toBeTruthy(); // the name says the method: not said twice
    expect(screen.queryByText(/^Model/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Config/ })).toBeNull();
  });

  it("links to the configuration with its profile and its overrides", () => {
    const { onConfig } = show({ ...run, config: { file: "offline.yaml", overrides: { "ocr.dpi": 300, "a.b": 1 } } });
    fireEvent.click(screen.getByRole("button", { name: "Config: offline.yaml + 2 overrides" }));
    expect(onConfig).toHaveBeenCalledTimes(1);
  });

  it("links to the overrides alone when the run names no profile file, and to the file alone without overrides", () => {
    show({ ...run, config: { overrides: { "ocr.dpi": 300 } } });
    expect(screen.getByRole("button", { name: "Config + 1 override" })).toBeTruthy();
    show({ ...run, config: { file: "vlm.yaml", overrides: {} } });
    expect(screen.getByRole("button", { name: "Config: vlm.yaml" })).toBeTruthy();
  });
});
