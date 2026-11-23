import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "@/api/client";
import * as queries from "@/api/queries";
import { go } from "@/lib/routes";
import { makeDatasetCase, makeDatasetDetail } from "@/test/fixtures";

import { CaseDetail } from "./CaseDetail";
import { DISCARD, notePage, readLabel } from "./helpers";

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
  render(<CaseDetail datasetFile="scans.yaml" current={current} detail={detail} initialPage={page} />);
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
    screen.getByText("No notes for page 1.");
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
    screen.getByText("Doe");
    expect(screen.queryByText("donor_details.forenames")).toBeNull(); // null: not labelled
    const img = screen.getByRole("img", { name: "small.pdf, page 2" });
    expect(img.className).toContain("is-loading");
    fireEvent.error(img);
    expect(screen.getByRole("alert").textContent).toMatch(/^Page 2 could not be loaded./);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const again = screen.getByRole("img", { name: "small.pdf, page 2" });
    expect(again.getAttribute("src")).toMatch(/retry=2$/);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("readLabel", () => {
  it("reads one JSON object, and says why anything else is not sent", () => {
    expect(readLabel('{"a": 1}')).toEqual({ label: { a: 1 }, problem: null });
    expect(readLabel("{ a: 1 }").problem).toMatch(/^This is not valid JSON, so nothing was sent: /);
    for (const text of ["[1]", "null", "3"]) expect(readLabel(text).problem).toMatch(/one JSON object/);
  });
});

describe("CaseDetail, Edit label", () => {
  const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Golden label (JSON)" });
  const editButton = () => screen.getByRole("button", { name: "Edit label" });
  /** The case shown beside an in-app link, its label editor open, its text replaced by `text` if given. */
  async function edit(text?: string) {
    const user = userEvent.setup();
    render(
      <>
        <CaseDetail datasetFile="scans.yaml" current={current} detail={detail} />
        <a href="#/runs">Runs</a>
      </>,
    );
    await user.click(editButton());
    if (text !== undefined) {
      await user.clear(box());
      await user.paste(text);
    }
    return user;
  }

  beforeEach(() => history.replaceState(null, "", "/#/datasets/scans.yaml"));

  it("opens on the golden document as JSON, focused, and saves the edited one, then says so and reloads", async () => {
    const save = vi.spyOn(api, "updateCase").mockResolvedValue({ saved: "small-form.golden.json" });
    const reload = vi.spyOn(queries, "invalidateDatasets");
    const user = await edit();
    const region = screen.getByRole("status"); // there before the news, so it is announced
    expect(region.textContent).toBe("");
    expect(document.activeElement).toBe(box());
    expect(JSON.parse(box().value)).toEqual(detail.document);
    expect(screen.queryByRole("region", { name: "Golden values" })).toBeNull(); // the editor in its place
    await user.clear(box());
    await user.paste('{"donor_details": {"surname": "Dee"}}');
    await user.click(screen.getByRole("button", { name: "Save label" }));
    expect(save).toHaveBeenCalledWith(
      { datasetFile: "scans.yaml", caseId: "small-form" },
      { donor_details: { surname: "Dee" } },
    );
    expect((await screen.findByRole("status")).textContent).toBe("Saved small-form.golden.json");
    expect(screen.getByRole("status")).toBe(region);
    expect(reload).toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Golden label (JSON)" })).toBeNull();
    expect(document.activeElement).toBe(editButton()); // focus back where it was
  });

  it("never sends what is not JSON, and says why", async () => {
    const save = vi.spyOn(api, "updateCase");
    const user = await edit('{"donor_details": ');
    await user.click(screen.getByRole("button", { name: "Save label" }));
    expect(screen.getByRole("alert").textContent).toMatch(/not valid JSON, so nothing was sent/);
    expect(box()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { description: /not valid JSON/ })).toBe(box());
    await user.clear(box());
    await user.paste("[]");
    await user.click(screen.getByRole("button", { name: "Save label" }));
    expect(screen.getByRole("alert").textContent).toMatch(/one JSON object/);
    expect(save).not.toHaveBeenCalled();
  });

  it("lists the schema's errors, path by path, when the server refuses the label (422)", async () => {
    const report = {
      valid: false,
      errors: [
        { path: "donor_details.dob", message: "not a date", source: "pydantic" },
        { path: "donor_details.title", message: "not one of Mr, Mrs", source: "json-schema" },
      ],
    };
    vi.spyOn(api, "updateCase").mockRejectedValue(new ApiError(422, report));
    const user = await edit('{"donor_details": {"dob": "soon"}}');
    await user.click(screen.getByRole("button", { name: "Save label" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/schema rejects this label, so nothing was saved/);
    expect([...alert.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "donor_details.dob: not a date",
      "donor_details.title: not one of Mr, Mrs",
    ]);
    expect(box().value).toBe('{"donor_details": {"dob": "soon"}}'); // kept, to correct
  });

  it("shows any other refusal in the server's words", async () => {
    vi.spyOn(api, "updateCase").mockRejectedValue(new ApiError(404, "unknown case small-form"));
    const user = await edit();
    await user.click(screen.getByRole("button", { name: "Save label" }));
    expect((await screen.findByRole("alert")).textContent).toBe("unknown case small-form");
  });

  it("cancels at once with no changes, and asks first with some, keeping them on a no", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = await edit();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(editButton());
    await user.click(editButton());
    await user.type(box(), " ");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).toHaveBeenCalledWith(DISCARD.label);
    expect(box().value.endsWith(" ")).toBe(true); // kept: the user said no
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "Golden label (JSON)" })).toBeNull();
    screen.getByText("Doe"); // the label as it was
    expect(document.activeElement).toBe(editButton());
  });

  it("asks before a link or go() leaves unsaved changes, and not while there are none", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = await edit();
    await user.click(screen.getByRole("link", { name: "Runs" }));
    expect(confirm).not.toHaveBeenCalled(); // nothing changed yet: nothing to lose
    expect(window.location.hash).toBe("#/runs");
    history.replaceState(null, "", "/#/datasets/scans.yaml");
    await user.type(box(), " ");
    await user.click(screen.getByRole("link", { name: "Runs" }));
    expect(confirm).toHaveBeenCalledWith(DISCARD.label);
    expect(window.location.hash).toBe("#/datasets/scans.yaml"); // stayed
    go("#/datasets");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe("#/datasets/scans.yaml");
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("link", { name: "Runs" }));
    expect(window.location.hash).toBe("#/runs");
  });
});
