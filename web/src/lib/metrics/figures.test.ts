// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { EvalCase, RunSummary } from "@/api/types";
import { makeEvalCase, makeRunMetrics, makeRunSummary } from "@/test/fixtures";

import {
  caseFigures,
  lowestNotFlagged,
  meanF1,
  meanReview,
  mistakesFlagged,
  mistakesIn,
  runFigures,
  silentOf,
  totals,
  worstCases,
  worstF1,
} from "./figures";

type SummaryCase = RunSummary["cases"][number];
/** A run of cases that record only the figures given: what is left out is what an older run
 *  did not record, so the cases are not filled in from the recording. */
const summary = (cases: Partial<SummaryCase>[]): RunSummary =>
  makeRunSummary({
    name: "r",
    strategy: "hybrid",
    config: {},
    passed: true,
    created: "",
    elapsed_s: 0,
    usd: 0,
    cases: cases as SummaryCase[],
  });

describe("run figures", () => {
  it("judges a run by its worst case", () => {
    expect(worstF1(summary([{ f1: 0.97 }, { f1: 1 }]))).toBe(0.97);
  });

  it("reports review load and silent errors only when every case recorded them", () => {
    expect(meanReview(summary([{ not_flagged: 0.8 }, { not_flagged: 0.6 }]))).toBeCloseTo(0.7);
    expect(meanReview(summary([{ not_flagged: 0.8 }, {}]))).toBeNull();
    expect(silentOf(summary([{ silent_errors: 1 }, { silent_errors: 0 }]))).toBe(1);
    expect(silentOf(summary([{ silent_errors: 1 }, { silent_errors: null }]))).toBeNull();
  });

  it("has no worst case or means for a run with no cases", () => {
    const empty = summary([]);
    expect(worstF1(empty)).toBeNull();
    expect(meanF1(empty)).toBeNull();
    expect(runFigures(empty)).toMatchObject({ silent: 0, docs: 0 });
  });

  it("counts flagged mistakes only when every case recorded them", () => {
    expect(
      mistakesFlagged(
        summary([
          { errors: 4, errors_flagged: 3 },
          { errors: 0, errors_flagged: 0 },
        ]),
      ),
    ).toEqual({
      flagged: 3,
      errors: 4,
    });
    expect(mistakesFlagged(summary([{ errors: 4, errors_flagged: 3 }, { errors: null }]))).toBeNull();
  });
});

describe("totals", () => {
  const kase = (f1: number, usd: number | null, silent: number, review: number | null = 0.5): EvalCase =>
    makeEvalCase({
      metrics: {
        f1,
        precision: f1,
        recall: f1,
        critical_accuracy: 1,
        mean_char_similarity: 1,
        correct: 10,
        expected_fields: 10,
      },
      elapsed_s: 2,
      ops: makeRunMetrics({ review: { not_flagged_rate: review }, cost: { usd, estimated: true } }),
      review_quality: { errors_flagged: 1, errors: 1 + silent, silent_errors: silent },
    });

  it("averages rates and sums counts, time and cost", () => {
    const t = totals([kase(1, 0.01, 0), kase(0.9, 0.02, 1)]);
    expect(t.f1).toBeCloseTo(0.95);
    expect(t.worstF1).toBe(0.9);
    expect(t.worstCritical).toBe(1);
    expect(t.correct).toBe(20);
    expect(t.elapsed).toBe(4);
    expect(t.usd).toBeCloseTo(0.03);
    expect(t.silent).toBe(1);
    expect(t.estimated).toBe(true);
  });

  it("takes a repeated case's mean and lowest critical figure, and adds up the runs with every critical field right", () => {
    const spread = (mean: number, min: number) => ({ mean, min, max: 1 });
    const repeated = {
      ...kase(1, 0.01, 0),
      repeats: 3,
      summary: { critical_accuracy: spread(0.9, 0.8), all_critical_right: 2 } as EvalCase["summary"],
    };
    const once = { ...kase(1, 0.01, 0), metrics: { ...kase(1, 0.01, 0).metrics, critical_accuracy: 1 } };
    const t = totals([repeated, once]);
    expect(t.criticalMean).toBeCloseTo(0.95); // 90% and 100%
    expect(t.criticalLow).toBe(0.8);
    expect(t.repeats).toBe(3);
    expect(t.allCriticalRight).toEqual({ right: 3, of: 4 }); // 2 of 3, and 1 of 1
    // A run before repeats: once each, all right when the figure is 100%.
    expect(totals([once]).allCriticalRight).toEqual({ right: 1, of: 1 });
    expect(totals([once]).repeats).toBe(1);
  });

  it("leaves cost unpriced if any case is", () => {
    expect(totals([kase(1, 0.01, 0), kase(1, null, 0)]).usd).toBeNull();
  });

  it("leaves the review share unrecorded if any case lacks it, rather than counting it as 0", () => {
    // The run list's mean (meanReview) and the case table's totals now agree on this.
    expect(totals([kase(1, 0, 0, 0.8), kase(1, 0, 0, null)]).review).toBeNull();
    expect(totals([kase(1, 0, 0, 0.8), kase(1, 0, 0, 0.6)]).review).toBeCloseTo(0.7);
  });

  it("reads the same figures from a run's cases and from its summary", () => {
    const cases = [kase(1, 0.01, 0, 0.8), kase(0.9, 0.02, 1, null)];
    const listed = summary(
      cases.map((c) => ({
        f1: c.metrics.f1,
        not_flagged: c.ops!.review.not_flagged_rate,
        silent_errors: c.review_quality!.silent_errors,
      })),
    );
    expect(totals(cases).review).toBe(meanReview(listed));
    expect(totals(cases).silent).toBe(silentOf(listed));
    expect(totals(cases).worstF1).toBe(worstF1(listed));
  });
});

describe("caseFigures", () => {
  it("gives one case the shape of the totals, not recorded where it predates ops metrics", () => {
    const c = makeEvalCase({
      metrics: {
        f1: 0.9,
        precision: 1,
        recall: 0.8,
        critical_accuracy: 1,
        mean_char_similarity: 0.95,
        correct: 9,
        expected_fields: 10,
      },
      elapsed_s: 3,
      ops: undefined, // a run recorded before the review and cost figures
      review_quality: undefined,
    });
    const f = caseFigures(c);
    expect(f).toMatchObject({ f1: 0.9, correct: 9, expected: 10, docs: 1, ops: false });
    expect(f.review).toBeNull();
    expect(f.silent).toBeNull();
    expect(f.usd).toBeNull();
  });
});

describe("worstCases", () => {
  const scored = (id: string, f1: number, critical: number) =>
    makeEvalCase({ id, metrics: { f1, critical_accuracy: critical } });

  it("finds the case with the lowest F1 and the one with the lowest critical accuracy, the first of a tie", () => {
    const cases = [scored("a", 0.99, 0.9), scored("b", 0.9, 1), scored("c", 0.9, 0.9)];
    const worst = worstCases(cases);
    expect(worst?.f1.id).toBe("b");
    expect(worst?.critical.id).toBe("a");
  });

  it("has none for a run with no cases", () => {
    expect(worstCases([])).toBeNull();
  });
});

describe("time and cost over repeats", () => {
  const base = makeEvalCase();
  const once = base.per_repeat![0]!;
  const costOf = (usd: number) => ({ ...once.cost!, usd });

  it("counts a case run three times as its mean for one run, and the sum for every run", () => {
    const thrice = makeEvalCase({
      repeats: 3,
      elapsed_s: 9, // the shown run's
      ops: makeRunMetrics({ cost: { usd: 0.3 } }),
      per_repeat: [1, 2, 3].map((repeat) => ({ ...once, repeat, elapsed_s: repeat * 2, cost: costOf(repeat / 10) })),
      summary: {
        ...base.summary!,
        elapsed_s: { mean: 4, min: 2, max: 6 },
        usd: { mean: 0.2, min: 0.1, max: 0.3 },
      },
    });
    const t = totals([thrice]);
    expect(t.elapsed).toBe(4);
    expect(t.usd).toBeCloseTo(0.2);
    expect(t.elapsedTotal).toBe(12);
    expect(t.usdTotal).toBeCloseTo(0.6);
    // A repeat without a cost leaves the total unknown, not short.
    const unpriced = { ...thrice, per_repeat: thrice.per_repeat!.map((r, i) => (i ? r : { ...r, cost: undefined })) };
    expect(totals([unpriced]).usdTotal).toBeNull();
  });

  it("takes a summary's totals as given, and a case run once as its own figures", () => {
    const r = summary([
      { f1: 1, elapsed_s: 2, usd: 0.1, elapsed_total_s: 6, usd_total: 0.3, repeats: 3 },
      { f1: 1, elapsed_s: 1, usd: 0.05, repeats: 1 },
    ]);
    const t = runFigures(r);
    expect(t.elapsedTotal).toBe(7);
    expect(t.usdTotal).toBeCloseTo(0.35);
    // Saved before the totals, a case run several times has none.
    expect(runFigures(summary([{ f1: 1, elapsed_s: 2, usd: 0.1, repeats: 3 }])).elapsedTotal).toBeNull();
  });
});

describe("run figures for the run page", () => {
  const withRate = (id: string, rate: number | null) =>
    makeEvalCase({ id, ops: makeRunMetrics({ review: { not_flagged_rate: rate } }) });

  it("finds the case with the smallest share not flagged, skipping cases that did not record it", () => {
    expect(lowestNotFlagged([withRate("a", 0.9), withRate("b", 0.4), withRate("c", null)])?.id).toBe("b");
    expect(lowestNotFlagged([withRate("c", null)])).toBeNull();
    expect(lowestNotFlagged([])).toBeNull();
  });

  it("counts wrong, missing and unexpected fields over every case", () => {
    const m = (wrong: number, missing: number, unexpected: number) =>
      makeEvalCase({ metrics: { ...makeEvalCase().metrics, wrong, missing, unexpected } });
    expect(mistakesIn([m(1, 2, 3), m(0, 0, 1)])).toBe(7);
    expect(mistakesIn([])).toBe(0);
  });
});
