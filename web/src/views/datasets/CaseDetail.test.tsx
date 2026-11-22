import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { makeDatasetCase, makeDatasetDetail } from "@/test/fixtures";

import { CaseDetail } from "./CaseDetail";
import { notePage } from "./notePage";

const current = makeDatasetCase({ id: "small-form", input: "small.pdf", pages: 3 });
const detail = makeDatasetDetail({
  document: { donor_details: { surname: "Doe", forenames: null } },
  annotations: {
    "donor_details.surname": { page: 2, evidence: "Typed in box 1" },
    "donor_details.title": { page: "3", evidence: "Ticked Mrs" }, // the YAML wrote the page as text
    "donor_details.notes": { page: "2-3", evidence: "Across two pages" },
  },
});

/** The case, open on `page`, with every page's notes listed when `allNotes`. */
function renderDetail(page: number, allNotes = false) {
  render(<CaseDetail current={current} detail={detail} initialPage={page} />);
  if (allNotes) fireEvent.click(screen.getByRole("checkbox", { name: "Show labelling notes for all pages" }));
}
const shownPage = () => screen.getByRole("img").getAttribute("alt");
const notes = () => [...document.querySelectorAll("[data-note]")].map((n) => n.textContent);

describe("notePage", () => {
  it("reads a page written as a number or as digits, and nothing else", () => {
    expect(notePage(2)).toBe(2);
    expect(notePage(" 3 ")).toBe(3);
    expect(notePage("2-3")).toBeNull();
    expect(notePage(undefined)).toBeNull();
    expect(notePage(1.5)).toBeNull();
  });
});

describe("CaseDetail", () => {
  it("shows the notes for the page shown, a page written as text included", () => {
    renderDetail(3);
    expect(notes()).toEqual([expect.stringContaining("Ticked Mrs")]);
  });

  it("says when a page has no notes, and shows every note when asked", () => {
    renderDetail(1);
    expect(screen.getByText("No notes for page 1.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show labelling notes for all pages" }));
    expect(notes()).toHaveLength(3);
  });

  it("turns to a note's page, but not for a note on no one page", () => {
    renderDetail(1, true);
    fireEvent.click(screen.getByRole("button", { name: /Ticked Mrs/ }));
    expect(shownPage()).toBe("small.pdf, page 3");
    fireEvent.click(screen.getByRole("button", { name: /Across two pages/ }));
    expect(shownPage()).toBe("small.pdf, page 3");
  });

  it("never opens past the case's last page", () => {
    renderDetail(9);
    expect(shownPage()).toBe("small.pdf, page 3");
  });

  it("lists the golden values that are set, and says when the page image fails", () => {
    renderDetail(2);
    expect(screen.getByText("Doe")).toBeTruthy();
    expect(screen.queryByText("donor_details.forenames")).toBeNull(); // null: not labelled
    const img = screen.getByRole("img", { name: "small.pdf, page 2" });
    expect(img.className).toContain("is-loading");
    fireEvent.error(img);
    expect(screen.getByRole("alert").textContent).toBe("Page 2 could not be loaded.");
  });
});
