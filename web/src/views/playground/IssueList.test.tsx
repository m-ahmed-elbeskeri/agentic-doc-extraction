import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Issue } from "../../api/types";
import { IssueList } from "./IssueList";

const issue = (path: string | null, severity: Issue["severity"], code: string, message = code): Issue => ({
  path,
  severity,
  code,
  message,
  agent: "validation",
});
// A date with a warning and an error, a name with a note, and one about the whole document.
const ISSUES = [
  issue("donor_details.date_of_birth", "warning", "FORMAT", "not a date"),
  issue("donor_details.surname", "info", "LOW_CONFIDENCE"),
  issue("donor_details.date_of_birth", "error", "QUARANTINED", "kept out"),
  issue(null, "warning", "PAGES", "a page is blank"),
];

const list = (selected: string | null = null) => {
  const onSelect = vi.fn();
  const onOpen = vi.fn();
  render(<IssueList issues={ISSUES} selected={selected} onSelect={onSelect} onOpen={onOpen} />);
  return { onSelect, onOpen };
};

describe("IssueList", () => {
  it("lists one row per field, most severe first, each field's name its button", () => {
    render(<IssueList issues={ISSUES} selected={null} onSelect={() => {}} onOpen={() => {}} />);
    const severities = screen.getAllByText(/^(error|warning|info)$/).map((s) => s.textContent);
    expect(severities).toEqual(["error", "warning", "info"]);
    expect(screen.getByText("3 fields, 4 checks")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Donor details: Date of birth" })).toBeTruthy();
    expect(screen.getByText("Document").closest("button")).toBeNull(); // nothing to pick
  });

  it("nests no control in another: the rows are not buttons", () => {
    list("donor_details.date_of_birth");
    for (const button of screen.getAllByRole("button")) expect(button.parentElement?.closest("button")).toBeNull();
    expect(document.querySelector(".issue[role], .issue[tabindex]")).toBeNull();
  });

  it("picks a field by its name, then shows all its checks and a way to open it", () => {
    const { onSelect, onOpen } = list();
    expect(screen.getByText("kept out")).toBeTruthy(); // the most severe check
    expect(screen.queryByText("not a date")).toBeNull(); // the rest only once picked
    fireEvent.click(screen.getByRole("button", { name: "Donor details: Date of birth" }));
    expect(onSelect).toHaveBeenCalledWith("donor_details.date_of_birth");
    cleanup();
    const open = list("donor_details.date_of_birth");
    const name = screen.getByRole("button", { name: "Donor details: Date of birth" });
    expect(name.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("not a date")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open field" }));
    expect(open.onOpen).toHaveBeenCalledWith("donor_details.date_of_birth");
    expect(open.onSelect).not.toHaveBeenCalled(); // opening is not picking again
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("says when every check passed", () => {
    render(<IssueList issues={[]} selected={null} onSelect={() => {}} onOpen={() => {}} />);
    expect(screen.getByText("All checks passed")).toBeTruthy();
  });
});
