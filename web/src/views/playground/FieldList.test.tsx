import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Field, Issue } from "../../api/types";
import { FieldList } from "./FieldList";
import type { Context } from "./panelState";

const field = (path: string, page: number | null, patch: Partial<Field> = {}): Field => ({
  path,
  value: "x",
  raw: "x",
  confidence: 0.9,
  source: "rules",
  page,
  bbox: null,
  kind: "text",
  notes: [],
  ...patch,
});
const FIELDS = [
  field("donor_details.surname", 1),
  field("donor_details.forename", 1),
  field("donor_details.title", 1, { missing: true, value: null }), // an answer area left empty
  field("trustee_details[0].surname", 2),
];
const issue = (message: string): Issue => ({
  path: "donor_details.surname",
  severity: "warning",
  code: "C",
  message,
  agent: "validation",
});
const ctx: Context = {
  checks: new Map([["donor_details.surname", [issue("first check"), issue("second check")]]]),
  quarantined: new Set(),
  truth: new Map(),
  flagged: new Set(),
};

const list = (props: Partial<Parameters<typeof FieldList>[0]> = {}) =>
  render(
    <FieldList
      fields={FIELDS}
      page={1}
      scope="page"
      onScope={() => {}}
      ctx={ctx}
      selected={null}
      flash={0}
      onSelect={() => {}}
      {...props}
    />,
  );
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-path]")];

describe("FieldList", () => {
  it("lists the page's fields, or every page's, counting values read (not empty areas)", () => {
    const { rerender } = list();
    expect(rows().map((r) => r.dataset.path)).toEqual([
      "donor_details.surname",
      "donor_details.forename",
      "donor_details.title",
    ]);
    expect(screen.getByRole("radio", { name: /^Page 1/ }).textContent).toBe("Page 12");
    expect(screen.getByRole("radio", { name: /^All pages/ }).textContent).toBe("All pages3");
    rerender(
      <FieldList
        fields={FIELDS}
        page={1}
        scope="all"
        onScope={() => {}}
        ctx={ctx}
        selected={null}
        flash={0}
        onSelect={() => {}}
      />,
    );
    expect(rows()).toHaveLength(4);
  });

  it("says so when nothing was read on the page", () => {
    list({ page: 3 });
    expect(screen.getByText("No values were read on this page.")).toBeTruthy();
    expect(rows()).toEqual([]);
  });

  it("switches between the page and every page", () => {
    const onScope = vi.fn();
    list({ onScope });
    fireEvent.click(screen.getByRole("radio", { name: /^All pages/ }));
    expect(onScope).toHaveBeenCalledWith("all");
  });

  it("is one Tab stop: the selected field when it is listed, else the first", () => {
    const tabStops = () =>
      rows()
        .filter((r) => r.tabIndex === 0)
        .map((r) => r.dataset.path);
    const { unmount } = list({ selected: "donor_details.forename" });
    expect(tabStops()).toEqual(["donor_details.forename"]);
    unmount();
    list({ selected: "trustee_details[0].surname" }); // on another page
    expect(tabStops()).toEqual(["donor_details.surname"]);
  });

  it("selects the next or previous field with the up and down arrows", () => {
    const onSelect = vi.fn();
    list({ onSelect, selected: "donor_details.surname" });
    fireEvent.keyDown(rows()[0]!, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.forename");
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1]!, { key: "ArrowUp" });
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.surname");
  });

  it("lists a selected field's other checks when asked, and keeps them listed", () => {
    list({ selected: "donor_details.surname" });
    expect(screen.queryByText("second check")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "and 1 more check" }));
    expect(screen.getByText("second check")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "and 1 more check" })).toBeNull();
  });
});
