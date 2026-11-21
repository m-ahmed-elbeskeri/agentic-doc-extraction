import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FieldResult } from "../../../api/types";
import { useSectionSpy } from "./useSectionSpy";

const field = (path: string, status: FieldResult["status"] = "correct"): FieldResult => ({
  path,
  expected: "x",
  predicted: "y",
  status,
  similarity: 1,
  critical: false,
});
const sections: [string, FieldResult[]][] = [
  ["Donor", [field("donor_details.a"), field("donor_details.b", "wrong")]],
  ["Trustee 1", [field("trustee_details[0].a", "missing")]],
  ["Trustee 2", [field("trustee_details[1].a")]],
];

// The All fields table's section headings, each at a top on the screen as a scrolled page has it.
let tops: Record<string, number> = {};
const body = { current: document.createElement("div") };
for (const [name] of sections) {
  const head = body.current.appendChild(document.createElement("h4"));
  head.dataset.section = name;
  head.textContent = name;
  head.getBoundingClientRect = () => ({ top: tops[name] ?? 0 }) as DOMRect;
}
const silent = new Set(["trustee_details[0].a"]);
const spyOn = (initialProps: { listening: boolean; shown: boolean }) =>
  renderHook((p) => useSectionSpy(body, sections, silent, { ...p, layout: "" }), { initialProps });

describe("useSectionSpy", () => {
  it("outlines each section with its mistakes", () => {
    const { result } = spyOn({ listening: false, shown: true });
    expect(result.current.outline).toEqual([
      { name: "Donor", wrong: 1, silent: 0 },
      { name: "Trustee 1", wrong: 1, silent: 1 },
      { name: "Trustee 2", wrong: 0, silent: 0 },
    ]);
  });

  it("marks the section whose heading has passed the top, as the page scrolls", () => {
    tops = { Donor: -400, "Trustee 1": 40, "Trustee 2": 600 };
    const { result } = spyOn({ listening: true, shown: true });
    expect(result.current.here).toBe("Trustee 1");
    tops = { Donor: -900, "Trustee 1": -500, "Trustee 2": 20 };
    // Read once a frame however many scroll events it brings.
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
    act(() => {
      for (let i = 0; i < 5; i++) window.dispatchEvent(new Event("scroll"));
    });
    expect(frames).toHaveLength(1);
    expect(result.current.here).toBe("Trustee 1"); // not before the frame
    act(() => frames[0]?.(0));
    expect(result.current.here).toBe("Trustee 2");
  });

  it("marks nothing while it is not following the scroll", () => {
    tops = {};
    const { result, rerender } = spyOn({ listening: true, shown: true });
    expect(result.current.here).toBe("Trustee 2"); // every heading at the top: the last one
    rerender({ listening: false, shown: true });
    expect(result.current.here).toBeNull();
  });

  it("scrolls to a section's heading once the table shows it", async () => {
    const scrolled = vi.fn();
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled(this.textContent);
    });
    tops = { Donor: 0, "Trustee 1": 300, "Trustee 2": 600 };
    const { result, rerender } = spyOn({ listening: false, shown: false });
    act(() => result.current.jumpTo("Trustee 1"));
    expect(scrolled).not.toHaveBeenCalled(); // All fields is not shown yet
    rerender({ listening: true, shown: true });
    await waitFor(() => expect(scrolled).toHaveBeenCalledWith("Trustee 1"));
  });

  it("scrolls once per jump, not again when All fields is shown again", async () => {
    const scrolled = vi.fn();
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled(this.textContent);
    });
    const { result, rerender } = spyOn({ listening: true, shown: true });
    act(() => result.current.jumpTo("Trustee 2"));
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
    // Mistakes, then All fields again: the old jump must not scroll the page back.
    rerender({ listening: false, shown: false });
    rerender({ listening: true, shown: true });
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(scrolled).toHaveBeenCalledTimes(1);
    act(() => result.current.jumpTo("Trustee 2")); // the same section again is a new jump
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(2));
  });
});
