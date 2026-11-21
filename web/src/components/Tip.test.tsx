import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Th } from "./Tip";

/** The visible popup, drawn on the body while shown. */
const pop = () => document.querySelector("[data-tip-pop]");

describe("Tip", () => {
  it("puts its tooltip on the page only while shown", () => {
    render(
      <table>
        <thead>
          <tr>
            <Th tip="What this column is">Column</Th>
          </tr>
        </thead>
      </table>,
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
      <table>
        <thead>
          <tr>
            <Th tip="What this column is">Column</Th>
          </tr>
        </thead>
      </table>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Column" }));
    expect(pop()).toBeTruthy();
    fireEvent.scroll(document.body);
    expect(pop()).toBeNull();
  });
});
