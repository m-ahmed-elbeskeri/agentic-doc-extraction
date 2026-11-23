import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ColumnGuide, Th, Tip } from "./Tip";

/** The visible popup, drawn on the body while shown. */
const pop = () => document.querySelector("[data-tip-pop]");

describe("Tip", () => {
  it("puts its tooltip on the page only while shown", () => {
    render(
      <p>
        <Tip text="What this column is">Column</Tip>
      </p>,
    );
    const trigger = screen.getByRole("button", { name: "Column" }); // the name is the label alone
    // The description is always on the page, so a screen reader has it whether or not it shows.
    expect(document.getElementById(trigger.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "What this column is",
    );
    expect(pop()).toBeNull();
    fireEvent.focus(trigger);
    expect(pop()?.textContent).toBe("What this column is");
    expect(pop()?.getAttribute("aria-hidden")).toBe("true"); // seen, not read twice
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(pop()).toBeNull();
  });

  it("hides its tooltip when anything scrolls, since it is drawn at fixed coordinates", () => {
    render(
      <p>
        <Tip text="What this column is">Column</Tip>
      </p>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Column" }));
    expect(pop()).toBeTruthy();
    fireEvent.scroll(document.body);
    expect(pop()).toBeNull();
  });
});

const notes = [
  { key: "plain", label: "Plain", tip: "Only explained" },
  { key: "sorted", label: "Sorted", tip: "Explained and sortable" },
];

function Guided({ onSort = () => {} }: { onSort?: () => void }) {
  return (
    <ColumnGuide notes={notes}>
      <table>
        <thead>
          <tr>
            <Th note="plain">Plain</Th>
            <Th note="sorted" sort="descending" onSort={onSort}>
              Sorted
            </Th>
          </tr>
        </thead>
      </table>
    </ColumnGuide>
  );
}

const toggle = () => screen.getByRole("button", { name: "What the columns mean" });

describe("ColumnGuide", () => {
  it("names a sort button by its column alone: the order is in aria-sort, not an arrow in the name", () => {
    render(<Guided />);
    const sort = screen.getByRole("button", { name: "Sorted" }); // exactly, no " ↓"
    expect(sort.closest("th")?.getAttribute("aria-sort")).toBe("descending");
    expect(sort.textContent).toContain("↓"); // still drawn for sighted users
  });

  it("makes only the toggletip and the sort buttons tab stops", async () => {
    const user = userEvent.setup();
    render(<Guided />);
    expect(screen.getAllByRole("button")).toHaveLength(2); // the toggletip, the sort; no button for Plain
    await user.tab();
    expect(document.activeElement).toBe(toggle());
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Sorted/ }));
    await user.tab();
    expect(document.activeElement).toBe(document.body);
  });

  it("describes each header by its explanation, which stays on the page while closed", () => {
    render(<Guided />);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("columnheader", { name: "Plain" })).toHaveProperty("tabIndex", -1);
    expect(screen.getByRole("columnheader", { name: "Plain", description: "Only explained" })).toBeTruthy();
    const sort = screen.getByRole("button", { name: "Sorted", description: "Explained and sortable" });
    expect(sort.closest("th")?.getAttribute("aria-sort")).toBe("descending");
  });

  it("opens and closes by keyboard, Escape returning focus to its button", async () => {
    const user = userEvent.setup();
    render(<Guided />);
    const panel = () => document.getElementById(toggle().getAttribute("aria-controls") ?? "");
    expect(panel()?.hidden).toBe(true);
    expect(screen.queryAllByRole("definition")).toEqual([]); // closed: out of the reading order
    await user.tab();
    await user.keyboard("{Enter}");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(panel()?.hidden).toBe(false);
    expect(screen.getAllByRole("definition").map((d) => d.textContent)).toEqual([
      "Only explained",
      "Explained and sortable",
    ]);
    await user.keyboard("{Escape}");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle());
    await user.keyboard(" ");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    await user.keyboard(" ");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("leaves focus where it is when Escape is pressed elsewhere, still closing", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    render(<Guided onSort={onSort} />);
    await user.click(toggle());
    const sort = screen.getByRole("button", { name: /^Sorted/ });
    sort.focus();
    await user.keyboard("{Escape}");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(sort);
    await user.keyboard("{Enter}");
    expect(onSort).toHaveBeenCalledOnce();
  });

  it("shows a header's explanation on hover too, as an extra", () => {
    render(<Guided />);
    fireEvent.mouseEnter(screen.getByText("Plain", { selector: "th span" }));
    expect(pop()?.textContent).toBe("Only explained");
  });
});
