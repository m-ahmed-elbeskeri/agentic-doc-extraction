import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FieldResult } from "../../../api/types";
import { makeEvalCase } from "../../../test/fixtures";
import type { CaseLens } from "./CaseReport";
import { FieldMap } from "./FieldMap";

/** The case report's lens, with nothing flagged or focused unless the test says. */
const lens = (patch: Partial<CaseLens> = {}): CaseLens => ({
  silent: new Set(),
  flagged: new Set(),
  focus: null,
  onSelect: () => {},
  onPage: () => {},
  ...patch,
});

const field = (path: string): FieldResult => ({
  path,
  expected: "x",
  predicted: "x",
  status: "correct",
  similarity: 1,
  critical: false,
});

// Two rows: Donor has three cells, Trustee 1 one.
const donor = ["donor_details.a", "donor_details.b", "donor_details.c"].map(field);
const trustee = [field("trustee_details[0].a")];
const evalCase = makeEvalCase({
  id: "a",
  fields: [...donor, ...trustee],
  metrics: { correct: 4, wrong: 0, missing: 0, unexpected: 0 },
});

const cell = (path: string) => document.querySelector<HTMLElement>(`[data-cell="${path}"]`)!;
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

describe("FieldMap", () => {
  it("is one Tab stop that the arrow keys move through, up and down changing row", () => {
    render(
      <FieldMap
        evalCase={evalCase}
        sections={[
          ["Donor", donor],
          ["Trustee 1", trustee],
        ]}
        changed={new Set()}
        lens={lens()}
        onPick={() => {}}
      />,
    );
    expect([...document.querySelectorAll("[data-cell]")].filter((b) => b.getAttribute("tabindex") === "0")).toEqual([
      cell("donor_details.a"),
    ]);
    cell("donor_details.a").focus();
    press("ArrowLeft"); // at the start: stays
    expect(document.activeElement).toBe(cell("donor_details.a"));
    press("ArrowRight");
    press("ArrowRight");
    expect(document.activeElement).toBe(cell("donor_details.c"));
    press("ArrowDown"); // the next row has one cell: the column is kept as far as it goes
    expect(document.activeElement).toBe(cell("trustee_details[0].a"));
    press("ArrowUp");
    expect(document.activeElement).toBe(cell("donor_details.a"));
    press("ArrowLeft");
    press("ArrowRight");
    press("ArrowRight");
    press("ArrowRight");
    press("ArrowRight"); // right runs on into the next row
    expect(document.activeElement).toBe(cell("trustee_details[0].a"));
    // The Tab stop follows, and the readout names the field.
    expect(cell("trustee_details[0].a").tabIndex).toBe(0);
    expect(screen.getByTestId("field-readout").textContent).toContain("Trustee details 1: A");
  });

  it("picks the field clicked", () => {
    const onPick = vi.fn();
    render(
      <FieldMap evalCase={evalCase} sections={[["Donor", donor]]} changed={new Set()} lens={lens()} onPick={onPick} />,
    );
    fireEvent.click(cell("donor_details.b"));
    expect(onPick).toHaveBeenCalledWith(donor[1]);
  });

  it("announces the readout for keyboard focus, not for a pointer crossing the grid", () => {
    render(
      <FieldMap
        evalCase={evalCase}
        sections={[["Donor", donor]]}
        changed={new Set()}
        lens={lens()}
        onPick={() => {}}
      />,
    );
    const readout = screen.getByTestId("field-readout");
    fireEvent.mouseEnter(cell("donor_details.b"));
    expect(readout.textContent).toContain("Donor details: B");
    expect(readout.getAttribute("aria-live")).toBe("off");
    fireEvent.focus(cell("donor_details.c"));
    expect(readout.textContent).toContain("Donor details: C");
    expect(readout.getAttribute("aria-live")).toBe("polite");
  });
});
