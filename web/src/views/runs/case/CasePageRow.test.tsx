import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { FieldResult } from "@/api/types";
import { makeField } from "@/test/fixtures";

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

  it("is focused from the keyboard too, and says when it is the one selected", async () => {
    const onFocus = vi.fn();
    row({ onFocus, selected: true });
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.className).toContain("is-selected");
    button.focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");
    expect(onFocus).toHaveBeenCalledTimes(2);
    expect(onFocus).toHaveBeenCalledWith("donor_details.surname");
    cleanup();
    row();
    expect(screen.getByRole("button").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows the expected value for a mistake no check looked at, with neither flag", () => {
    row();
    expect(screen.getByText(/^Expected/).textContent).toBe("Expected Smith");
  });

  it("says a field has no label, with no expected value to show", () => {
    row({ truth: undefined });
    expect(screen.getByText("no label")).toBeTruthy();
    expect(screen.queryByText(/^Expected/)).toBeNull();
    expect(screen.getByText(/^Smyth/)).toBeTruthy();
  });

  it("shows no expected value for a field read right", () => {
    row({ truth: { ...truth, status: "correct", expected: "Smyth" } });
    expect(screen.queryByText(/^Expected/)).toBeNull();
    expect(screen.getByText("Confidence 0.81")).toBeTruthy();
  });

  it("says nothing was read for a missing field, with no confidence", () => {
    row({ field: { ...field, missing: true, value: null }, truth: { ...truth, status: "missing", predicted: null } });
    expect(screen.getByText("missing: nothing read")).toBeTruthy();
    expect(screen.queryByText(/^Confidence/)).toBeNull();
  });

  it("says a value read but kept out of the output was not in it", () => {
    row({ truth: { ...truth, status: "missing", predicted: null } });
    expect(screen.getByText(/^read/).textContent).toBe("read Smyth but not in output");
  });
});
