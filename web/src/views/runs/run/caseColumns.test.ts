// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { Totals } from "@/lib/metrics/figures";

import { CASE_METRICS, costPer1000 } from "./caseColumns";

const caseMetric = (key: string) => CASE_METRICS.find((m) => m.key === key)!;

describe("case columns", () => {
  const t = {
    f1: 0.936,
    critical: 1,
    similarity: 0.98,
    correct: 45,
    expected: 50,
    review: 0.8,
    needsPerson: 1,
    flagged: 3,
    errors: 5,
    silent: 2,
    elapsed: 4.2,
    usd: 0.03,
    estimated: true,
    ops: true,
    docs: 2,
  } as Totals;

  it("formats a row's figures", () => {
    expect(CASE_METRICS.map((m) => m.format(t))).toEqual([
      "93.6%",
      "100.0%",
      "98.0%",
      "45 / 50",
      "80%",
      "1 / 2", // documents that still need a person
      "3 / 5",
      "2",
      "4.2s",
      "≈$15.00",
    ]);
    expect(costPer1000(t)).toBe("≈$15.00");
  });

  it("says yes or no for one document's need of a person, and nothing for a run that did not record it", () => {
    const person = caseMetric("person");
    expect(person.format({ ...t, docs: 1, needsPerson: 1 })).toBe("yes");
    expect(person.format({ ...t, docs: 1, needsPerson: 0 })).toBe("no");
    expect(person.format({ ...t, needsPerson: null })).toBeNull(); // drawn as "not recorded"
    expect(person.tone?.({ ...t, needsPerson: 1 })).toBe("tone-warn");
  });

  it("marks a figure below the case's gate and colours silent errors", () => {
    const gate = { min_f1: 0.95, min_critical_accuracy: 1 };
    expect(caseMetric("f1").gateMin?.(gate)).toBe(0.95);
    expect(caseMetric("silent").tone?.(t)).toBe("tone-bad");
    expect(caseMetric("silent").tone?.({ ...t, silent: 0 })).toBe("tone-good");
    expect(caseMetric("silent").tone?.({ ...t, silent: null })).toBeUndefined();
  });

  it("counts the silent errors in critical fields apart, when there are any", () => {
    expect(caseMetric("silent").format({ ...t, silent: 2, silentCritical: 1 })).toBe("2 (1 critical)");
    expect(caseMetric("silent").format({ ...t, silent: 2, silentCritical: 0 })).toBe("2");
    expect(caseMetric("silent").format({ ...t, silent: 2, silentCritical: null })).toBe("2"); // an older run
  });

  it("leaves figures a run predates unrecorded", () => {
    const bare = { ...t, review: null, flagged: null, silent: null, ops: false };
    expect(caseMetric("review").format(bare)).toBeNull();
    expect(caseMetric("flagged").format(bare)).toBeNull();
    expect(caseMetric("per1000").format(bare)).toBeNull();
  });
});
