import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Field, PageInfo } from "@/api/types";
import { nth } from "@/test/nth";

import { PageViewer } from "./PageViewer";

// jsdom does not scroll: record who asked to be scrolled to.
const scrolled = vi.fn();
beforeEach(() => {
  scrolled.mockReset();
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    scrolled((this as HTMLElement).dataset?.path);
  });
});

const pages: PageInfo[] = [1, 2].map((number) => ({ number, width: 1, height: 1.4, text_layer: false, sections: [] }));
const field = (path: string, y: number): Field => ({
  path,
  value: "x",
  raw: null,
  confidence: 0.99,
  source: "rules_extractor",
  page: 1,
  bbox: [0.1, y, 0.3, y + 0.02],
  kind: "",
  notes: [],
});
// Drawn in reading order, top first, whatever order they come in.
const fields = [field("donor_details.b", 0.5), field("donor_details.a", 0.2)];

const viewer = (props: Partial<Parameters<typeof PageViewer>[0]> = {}) => (
  <PageViewer
    pages={pages}
    page={1}
    onPage={() => {}}
    src={(n) => `/page/${n}.png`}
    fields={fields}
    selected={null}
    onSelect={() => {}}
    {...props}
  />
);
const boxes = () => [...document.querySelectorAll<SVGRectElement>("rect[data-path]")];

describe("PageViewer", () => {
  it("draws the boxes once the page's image has loaded, and says when it cannot", () => {
    const { rerender } = render(viewer());
    screen.getByText("Loading page 1");
    expect(boxes()).toHaveLength(0);
    fireEvent.load(screen.getByAltText("page 1"));
    expect(boxes().map((b) => b.dataset.path)).toEqual(["donor_details.a", "donor_details.b"]);

    // Another page waits for its own image, and a failed one says so.
    rerender(viewer({ page: 2 }));
    expect(boxes()).toHaveLength(0);
    fireEvent.error(screen.getByAltText("page 2"));
    expect(screen.getByRole("alert").textContent).toMatch(/^Page 2 could not be loaded./);
    // Try again asks for it under a new address, past the failure the browser cached.
    const before = screen.getByAltText("page 2").getAttribute("src");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    screen.getByText("Loading page 2");
    expect(screen.getByAltText("page 2").getAttribute("src")).not.toBe(before);
    fireEvent.load(screen.getByAltText("page 2"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves through the boxes with up and down, from the one selected", () => {
    const onSelect = vi.fn();
    const { rerender } = render(viewer({ onSelect }));
    fireEvent.load(screen.getByAltText("page 1"));
    const overlay = screen.getByRole("group", { name: /Fields on page 1/ });
    fireEvent.keyDown(overlay, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.a"); // none selected: the first
    rerender(viewer({ onSelect, selected: "donor_details.a" }));
    fireEvent.keyDown(overlay, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.b");
    expect(document.activeElement).toBe(boxes()[1]); // focus follows, for assistive technology
    rerender(viewer({ onSelect, selected: "donor_details.b" }));
    fireEvent.keyDown(overlay, { key: "ArrowDown" }); // the last: stays
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.b");
  });

  it("scrolls to a box picked elsewhere, not to one clicked on the page", () => {
    const onSelect = vi.fn();
    const { rerender } = render(viewer({ onSelect }));
    fireEvent.load(screen.getByAltText("page 1"));
    rerender(viewer({ onSelect, selected: "donor_details.b" })); // from a list
    expect(scrolled).toHaveBeenCalledWith("donor_details.b");

    scrolled.mockReset();
    fireEvent.click(nth(boxes(), 0));
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.a");
    rerender(viewer({ onSelect, selected: "donor_details.a" }));
    expect(scrolled).not.toHaveBeenCalled(); // already under the pointer
  });

  it("turns pages with left and right", () => {
    const onPage = vi.fn();
    render(viewer({ onPage }));
    fireEvent.load(screen.getByAltText("page 1"));
    const overlay = screen.getByRole("group", { name: /Fields on page 1/ });
    fireEvent.keyDown(overlay, { key: "ArrowLeft" }); // the first page: nowhere to go
    fireEvent.keyDown(overlay, { key: "ArrowRight" });
    expect(onPage.mock.calls).toEqual([[2]]);
  });
});
