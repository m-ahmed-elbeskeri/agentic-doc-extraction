import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ExtractResponse, Issue } from "@/api/types";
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
