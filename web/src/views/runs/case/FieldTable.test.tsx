import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FieldResult } from "@/api/types";
import { makeEvalCase } from "@/test/fixtures";
import { nth } from "@/test/nth";

import type { CaseLens } from "./CaseReport";
import { FieldTable } from "./FieldTable";

/** The case report's lens, with nothing flagged or focused unless the test says. */
const lens = (patch: Partial<CaseLens> = {}): CaseLens => ({
  silent: new Set(),
  flagged: new Set(),
  focus: null,
  onSelect: () => {},
  onPage: () => {},
  ...patch,
});

const row = (path: string, predicted: unknown): FieldResult => ({
  path,
  expected: { day: 1 },
  predicted,
  status: "wrong",
  similarity: 0.5,
  critical: false,
});

describe("FieldTable", () => {
  it("explains its columns in one guide, the headers described by it but not tab stops", () => {
    render(<FieldTable rows={[row("donor_details.dob", "x")]} lens={lens({})} />);
    for (const header of screen.getAllByRole("columnheader")) expect(header.querySelector("button")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Expected" }).getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Expected", description: /ground truth/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /What the columns mean/ })).toBeTruthy();
  });

  it("selects a row with the button that names it, or a click on the row, not with Locate", () => {
    const onSelect = vi.fn();
    const onPage = vi.fn();
    render(<FieldTable rows={[row("donor_details.dob", "x")]} lens={lens({ onPage, onSelect })} />);
    const tr = document.querySelector<HTMLElement>("tr[data-path]")!;
    expect(tr.tabIndex).toBe(-1); // the row is not a Tab stop of its own: its button is
    fireEvent.click(screen.getByRole("button", { name: "Donor details: Dob" }));
    fireEvent.click(nth(tr.querySelectorAll("td"), 1));
    expect(onSelect).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: /Locate/ }));
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onPage).toHaveBeenCalledWith("donor_details.dob");
  });

  it("says B read the same value when it did, even for a structured value", () => {
    const now = row("donor_details.dob", { day: 2 });
    const before = makeEvalCase({ fields: [row("donor_details.dob", { day: 2 })] }); // equal, not the same object
    render(<FieldTable rows={[now]} lens={lens({ inB: new Map(before.fields.map((f) => [f.path, f])) })} />);
    const cells = [...document.querySelectorAll("tr[data-path] td")].map((td) => td.textContent);
    expect(cells[5]).toBe("same"); // field, expected, extracted, result, review, then B
  });
});
