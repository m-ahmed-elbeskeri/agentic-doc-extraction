import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ExtractResponse, FieldResult, Issue } from "@/api/types";
import { strategyLabel } from "@/lib/labels";
import { makeExtract } from "@/test/fixtures";

import { contextOf } from "./panelState";
import { Summary } from "./Summary";

const base = makeExtract();
const issue = (path: string, severity: Issue["severity"], message: string): Issue => ({
  path,
  severity,
  code: "X",
  message,
  agent: "validation",
});
/** The server's recorded result, with three fields sent for review: one with a warning, one with an
 *  error, and one no check in the report names. No ground truth, so no silent errors. */
const result: ExtractResponse = {
  ...base,
  golden: null,
  report: {
    ...base.report,
    issues: [
      issue("donor_details.surname", "warning", "odd surname"),
      issue("donor_details.title", "error", "no title"),
    ],
    metrics: {
      ...base.report.metrics,
      review: {
        ...base.report.metrics.review,
        flagged_paths: ["donor_details.postcode", "donor_details.surname", "donor_details.title"],
      },
    },
  },
};

describe("Summary", () => {
  it("counts every field sent for review, as the metrics do, most severe first", () => {
    const onLocate = vi.fn();
    render(<Summary result={result} ctx={contextOf(result)} onLocate={onLocate} onChecks={() => {}} />);
    expect(screen.getByText("Needs review: 3 fields")).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((li) => within(li).getByRole("button"));
    expect(items.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Donor details: Title"),
      expect.stringContaining("Donor details: Surname"),
      expect.stringContaining("Donor details: Postcode"), // no check to show: last, but listed
    ]);
    expect(items[2]?.textContent).toContain("sent for review");
    fireEvent.click(items[2]!);
    expect(onLocate).toHaveBeenCalledWith("donor_details.postcode");
  });
});

describe("Summary, the document as a whole", () => {
  it("says whether the document still needs a person, apart from the share of fields flagged", () => {
    render(<Summary result={result} ctx={contextOf(result)} onLocate={() => {}} onChecks={() => {}} />);
    const withSummary = (summary: Partial<ExtractResponse["report"]["summary"]>) => ({
      ...result,
      report: { ...result.report, summary: { ...result.report.summary, ...summary } },
    });
    const show = (r: ExtractResponse) => {
      cleanup();
      render(<Summary result={r} ctx={contextOf(r)} onLocate={() => {}} onChecks={() => {}} />);
    };
    show(withSummary({ needs_human_review: true, blocking_issues: 2, advisory_issues: 1 }));
    expect(screen.getByText("Needs a person: yes (2 blocking issues, 1 advisory)")).toBeTruthy();
    // Advisory issues alone never make it yes.
    show(withSummary({ needs_human_review: false, blocking_issues: 0, advisory_issues: 1 }));
    expect(screen.getByText("Needs a person: no (1 advisory)")).toBeTruthy();
    expect(screen.getByText(/of fields not flagged/)).toBeTruthy();
    // A run saved before the split says only yes or no.
    show(withSummary({ needs_human_review: false, blocking_issues: undefined, advisory_issues: undefined }));
    expect(screen.getByText("Needs a person: no")).toBeTruthy();
  });
});

describe("Summary, checks the review queue does not hold", () => {
  it("counts only what the server sends for review: a non-reviewable low confidence, or a new code, is not queued", () => {
    const shown: ExtractResponse = {
      ...result,
      report: {
        ...result.report,
        issues: [
          issue("consent.given", "warning", "derived, low confidence"), // LOW_CONFIDENCE, not reviewable
          {
            ...issue("donor_details.date_of_birth", "warning", "day and month could be swapped"),
            code: "DATE_AMBIGUOUS",
          },
        ],
        metrics: {
          ...result.report.metrics,
          review: { ...result.report.metrics.review, flagged_paths: ["donor_details.date_of_birth"] },
        },
      },
    };
    render(<Summary result={shown} ctx={contextOf(shown)} onLocate={() => {}} onChecks={() => {}} />);
    expect(screen.getByText("Needs review: 1 field")).toBeTruthy();
    expect(screen.getByText(/day and month could be swapped/)).toBeTruthy();
    expect(screen.queryByText(/derived, low confidence/)).toBeNull();
  });
});

describe("Summary, against ground truth", () => {
  const truth = (path: string, status: FieldResult["status"], expected: unknown, predicted: unknown): FieldResult => ({
    path,
    expected,
    predicted,
    status,
    similarity: 0,
    critical: false,
  });
  /** Two mistakes no check flagged (one misread, one missed) and one that a check did flag. */
  const graded: ExtractResponse = {
    ...base,
    validation: { ...base.validation, valid: false },
    config: { ...base.config, name: undefined },
    golden: {
      case_id: "case",
      metrics: { ...base.golden!.metrics, f1: 0.5, expected_fields: 4 },
      fields: [
        truth("donor_details.surname", "wrong", "Doe", "Dee"),
        truth("donor_details.postcode", "missing", "AB1 2CD", null),
        truth("donor_details.title", "wrong", "Mr", "Ms"),
        truth("donor_details.forename", "correct", "Jo", "Jo"),
      ],
    },
    report: {
      ...base.report,
      strategy: "rules",
      issues: [issue("donor_details.title", "error", "no title")],
      summary: { ...base.report.summary, needs_human_review: true, blocking_issues: 1, advisory_issues: 0 },
      trace: { id: "t1", url: "https://trace.example/t1" },
      metrics: {
        ...base.report.metrics,
        latency: { ...base.report.metrics.latency, per_page_s: null },
        cost: {
          ...base.report.metrics.cost,
          usd: 0.02,
          estimated: true,
          model_requests: 2,
          input_tokens: 900,
          output_tokens: 100,
        },
        review: { ...base.report.metrics.review, flagged_paths: ["donor_details.title"], straight_through_rate: null },
      },
    },
  };

  it("lists the silent errors, each opening its field, in place of the review queue", () => {
    const onLocate = vi.fn();
    const onChecks = vi.fn();
    render(<Summary result={graded} ctx={contextOf(graded)} onLocate={onLocate} onChecks={onChecks} />);
    expect(screen.getByText("4 fields labelled in ground truth for this file")).toBeTruthy();
    expect(screen.getByText("F1 50.0% on this file")).toBeTruthy();
    expect(screen.getByText("Silent errors: 2 of 3 mistakes not flagged for review")).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((li) => within(li).getByRole("button"));
    expect(items.map((b) => b.textContent)).toEqual([
      expect.stringMatching(/^wrong.*Surname.*read Dee, expected Doe$/),
      expect.stringMatching(/^missing.*Postcode.*not read; expected AB1 2CD$/),
    ]); // the flagged mistake (title) is in the queue, not here
    fireEvent.click(items[1]!);
    expect(onLocate).toHaveBeenCalledWith("donor_details.postcode");
    fireEvent.click(screen.getByRole("button", { name: "Review in the Checks tab" }));
    expect(onChecks).toHaveBeenCalledTimes(1);
  });

  it("shows what the run did: schema errors, the strategy, the trace, estimated cost and its calls", () => {
    render(<Summary result={graded} ctx={contextOf(graded)} onLocate={() => {}} onChecks={() => {}} />);
    expect(screen.getByText("Needs a person: yes (1 blocking issue)")).toBeTruthy(); // no advisory: not said
    expect(screen.getByText("Schema errors")).toBeTruthy();
    expect(screen.getByText(strategyLabel("rules"))).toBeTruthy(); // no pipeline name: the strategy's
    expect(screen.getByRole("link", { name: "View trace" }).getAttribute("href")).toBe("https://trace.example/t1");
    expect(screen.getByText(/^≈/)).toBeTruthy();
    expect(screen.getByText("2 calls, 1,000 tokens")).toBeTruthy();
    expect(screen.queryByText(/per page/)).toBeNull();
    expect(screen.queryByText(/of fields not flagged/)).toBeNull();
  });

  it("says nothing needs review when nothing was flagged and nothing was missed", () => {
    const clean: ExtractResponse = {
      ...base,
      report: {
        ...base.report,
        summary: { ...base.report.summary, needs_human_review: false, blocking_issues: 0, advisory_issues: 0 },
        metrics: { ...base.report.metrics, review: { ...base.report.metrics.review, flagged_paths: [] } },
      },
    };
    render(<Summary result={clean} ctx={contextOf(clean)} onLocate={() => {}} onChecks={() => {}} />);
    expect(screen.getByText("Needs a person: no")).toBeTruthy(); // no issues: no split to show
    expect(screen.getByText("Nothing needs review")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review in the Checks tab" })).toBeNull();
    expect(screen.getByText("no model calls")).toBeTruthy();
  });
});
