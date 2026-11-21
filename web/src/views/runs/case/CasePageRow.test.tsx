import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FieldResult } from "../../../api/types";
import { makeField } from "../../../test/fixtures";
import { CasePageRow } from "./CasePageRow";

const field = makeField({ path: "donor_details.surname", value: "Smyth", confidence: 0.81, page: 1, notes: [] });
const truth = {
  path: field.path,
  status: "wrong",
  expected: "Smith",
  predicted: "Smyth",
  critical: true,
} as FieldResult;
const row = (props: Partial<Parameters<typeof CasePageRow>[0]> = {}) =>
  render(
    <CasePageRow
      field={field}
      truth={truth}
      inB={undefined}
      selected={false}
      silent={false}
      flagged={false}
      quarantined={false}
      onFocus={() => {}}
      {...props}
    />,
  );

describe("CasePageRow", () => {
  it("says whether a check flagged a mistake", () => {
    row({ flagged: true });
    expect(screen.getByText(/Flagged for review/)).toBeTruthy();
    cleanup();
    row({ silent: true });
    expect(screen.getByText(/Not flagged for review/).className).toBe("tone-bad");
  });

  it("shows B's value when comparing, and focuses the field when picked", () => {
    const onFocus = vi.fn();
    row({ inB: { ...truth, predicted: "Smith", status: "correct" }, quarantined: true, onFocus });
    expect(screen.getByText(/^B:/).textContent).toBe("B: Smith (correct)");
    expect(screen.getByText(/Confidence 0.81, not in output/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button"));
    expect(onFocus).toHaveBeenCalledWith("donor_details.surname");
  });
});
