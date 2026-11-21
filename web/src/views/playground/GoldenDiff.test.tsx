import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ExtractResponse, FieldResult } from "../../api/types";
import { makeExtract, makeFieldResult } from "../../test/fixtures";
import { GoldenDiff } from "./GoldenDiff";

const base = makeExtract();
const result = (status: FieldResult["status"], path: string, critical = false): FieldResult =>
  makeFieldResult({
    path,
    expected: "Doe",
    predicted: status === "correct" ? "Doe" : status === "missing" ? null : "Dee",
    status,
    similarity: 1,
    critical,
  });
const scored: ExtractResponse = {
  ...base,
  golden: {
    case_id: "a",
    metrics: { ...base.golden!.metrics, f1: 0.5 },
    fields: [
      result("correct", "donor_details.title"),
      result("missing", "donor_details.postcode"),
      result("wrong", "donor_details.surname", true),
    ],
  },
};

describe("GoldenDiff", () => {
  it("says a file outside the dataset cannot be scored", () => {
    render(<GoldenDiff result={{ ...base, golden: null }} onSelect={() => {}} />);
    expect(screen.getByText("No ground truth for this file")).toBeTruthy();
  });

  it("lists the mistakes first, in the usual order of results, then the correct fields", () => {
    render(<GoldenDiff result={scored} onSelect={() => {}} />);
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names).toEqual(["Donor details: Surnamecritical", "Donor details: Postcode", "Donor details: Title"]);
    expect(screen.getByText("F1 50.0%")).toBeTruthy();
  });

  it("picks a field once from its name or anywhere on its row", () => {
    const onSelect = vi.fn();
    render(<GoldenDiff result={scored} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /Postcode/ }));
    expect(onSelect).toHaveBeenCalledTimes(1); // the button, not the row as well
    const surnameRow = screen.getByRole("button", { name: /Surname/ }).closest("tr")!;
    fireEvent.click(surnameRow.cells[1]!);
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.surname");
    expect(onSelect).toHaveBeenCalledTimes(2);
  });
});
