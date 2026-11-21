import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { makeEvalCase } from "../../../test/fixtures";
import { CasePicker } from "./CasePicker";

const kase = (id: string, f1: number, passed: boolean) => makeEvalCase({ id, passed, metrics: { f1 } });
const CASES = [kase("first-case", 1, true), kase("second-case", 0.9, false)];

// A name as a browser hears it. jsdom (no layout) drops the spaces at the edges of the visually
// hidden spans that carry the extra words, so each space is optional here.
const named = (name: string) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/ /g, " ?")}$`);

describe("CasePicker", () => {
  it("names each case with its F1 and whether it fails its gate, and picks one", () => {
    const onPick = vi.fn();
    render(<CasePicker cases={CASES} active={CASES[0]!} onPick={onPick} />);
    const second = screen.getByRole("tab", { name: named("Second case, F1 90.0%, fails its gate") });
    expect(second.querySelector(".side-count.tone-bad")?.textContent).toContain("90.0%"); // a failed case's figure
    expect(screen.getByRole("tab", { selected: true }).getAttribute("aria-controls")).toBe("case-first-case");
    expect(second.getAttribute("aria-controls")).toBeNull(); // only the shown case's report exists
    fireEvent.click(second);
    expect(onPick).toHaveBeenCalledWith("second-case");
  });

  it("lists the cases in the sidebar under their own label, unique however many are drawn", () => {
    render(
      <>
        <CasePicker cases={CASES} active={CASES[1]!} onPick={() => {}} />
        <CasePicker cases={CASES} active={CASES[1]!} onPick={() => {}} />
      </>,
    );
    const lists = screen.getAllByRole("tablist", { name: "Case" });
    expect(lists).toHaveLength(2);
    expect(lists[0]?.getAttribute("aria-labelledby")).not.toBe(lists[1]?.getAttribute("aria-labelledby"));
    // Named by what it shows, with the words a figure needs (no aria-label that says otherwise).
    expect(screen.getAllByRole("tab", { selected: true })[0]?.getAttribute("aria-label")).toBeNull();
    expect(screen.getAllByRole("tab", { name: named("Second case, F1 90.0%, fails its gate") })).toHaveLength(2);
  });
});
