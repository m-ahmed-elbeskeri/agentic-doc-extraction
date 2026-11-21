import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { makeEvalCase, makeEvalResult } from "../../../test/fixtures";
import { RunHeader } from "./RunHeader";
import { RunVerdict } from "./RunVerdict";

const run = makeEvalResult({
  name: "r",
  strategy: "rules",
  passed: true,
  config: {},
  cases: [makeEvalCase({ id: "a", passed: true, failures: [], metrics: { f1: 1, critical_accuracy: 1 } })],
});
const verdict = (r = run, silent: number | null = null) =>
  render(<RunVerdict run={r} silent={silent} onCase={() => {}} onConfig={() => {}} />);
const LIMITS = { min_f1: 0.95, min_critical_accuracy: 1, require_schema_valid: true, max_silent_errors: 0 };

describe("RunHeader", () => {
  it("names the gate the run was held to, when it records one", () => {
    render(<RunHeader run={{ ...run, config: { strategy: "hybrid", gate: "cascade" } }} silent={null} />);
    expect(screen.getByText("Passes its cascade gates")).toBeTruthy();
  });

  it("says the run is not gated when a case had no gate to hold it to", () => {
    const ungated = {
      ...run,
      passed: false,
      gated: false,
      cases: [makeEvalCase({ id: "a", passed: false, gate: null })],
    };
    render(<RunHeader run={{ ...ungated, config: { strategy: "rules" } }} silent={null} />);
    expect(screen.getByText("Not gated: 1 case with no offline gate")).toBeTruthy();
  });

  it("stays small on every tab: the way back, the title and the verdict tag, nothing else", () => {
    render(
      <RunHeader run={{ ...run, config: { name: "Offline", model: "m-1", file: "offline.yaml" } }} silent={null} />,
    );
    const header = screen.getByRole("banner");
    expect(header.textContent).toBe("← All runsrPasses its offline gates");
  });
});

describe("RunVerdict", () => {
  it("gives each case against the limits its run recorded", () => {
    const passing = makeEvalCase({
      id: "a",
      passed: true,
      thresholds: LIMITS,
      metrics: { f1: 1, critical_accuracy: 1 },
      review_quality: { silent_errors: 0 },
    });
    verdict({ ...run, cases: [passing] });
    expect(screen.getByText(/^A:/).textContent).toBe(
      "A: F1 100.0% (needs 95%), critical fields 100.0% (needs 100%), silent errors 0 (at most 0)",
    );
  });

  it("gives a failing case's figures and the server's reasons, the silent errors among them", () => {
    const failing = makeEvalCase({
      id: "a",
      passed: false,
      thresholds: LIMITS,
      metrics: { f1: 1, critical_accuracy: 1 },
      review_quality: { silent_errors: 2 },
      failures: ["silent_errors 2 > max_silent_errors 0"],
    });
    verdict({ ...run, passed: false, cases: [failing] });
    const line = screen.getByRole("button", { name: "A" }).parentElement!;
    expect(line.textContent).toContain("silent errors 2 (at most 0)");
    expect(line.textContent).toContain("failed: silent_errors 2 > max_silent_errors 0");
  });

  it("gives an older run's failing case the server's reasons alone, working out no limits", () => {
    const old = makeEvalCase({ id: "a", passed: false, thresholds: undefined, failures: ["f1 0.900 < min_f1 0.950"] });
    verdict({ ...run, passed: false, cases: [old] });
    expect(screen.getByRole("button", { name: "A" }).parentElement!.textContent).toBe(
      "A: failed: f1 0.900 < min_f1 0.950",
    );
  });

  it("counts the silent errors of a run that passed, claiming nothing about its gate", () => {
    verdict(run, 2);
    expect(screen.getByText(/2 silent errors, listed first under Mistakes/)).toBeTruthy();
    expect(screen.queryByText(/not part of the gate/)).toBeNull();
  });

  it("gives each case against its gate, then how the run was made", () => {
    verdict({
      ...run,
      config: { name: "Hybrid cascade", strategy: "hybrid", model: "m-1", provider: "handoff" },
    });
    expect(screen.getByText(/^A:/)).toBeTruthy();
    expect(screen.getByText("Hybrid cascade")).toBeTruthy();
    expect(screen.getByText("m-1")).toBeTruthy();
    expect(screen.getByText("answers by hand-off")).toBeTruthy();
  });
});

describe("RunVerdict, not gated", () => {
  it("names the case that had no gate", () => {
    verdict({
      ...run,
      passed: false,
      gated: false,
      cases: [makeEvalCase({ id: "a", passed: false, gate: null, failures: [] })],
    });
    expect(screen.getByText("no gate, so not gated", { exact: false })).toBeTruthy();
  });
});
