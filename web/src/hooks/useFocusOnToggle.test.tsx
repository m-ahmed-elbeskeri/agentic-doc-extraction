import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { useFocusOnToggle } from "./useFocusOnToggle";

/** A disclosure whose toggle moves focus to "inside" on open and back to "toggle" on close; its
 *  "Open from elsewhere" button opens it the way another part of the page might, not by a toggle. */
function Disclosure() {
  const [open, setOpen] = useState(false);
  const toggle = useFocusOnToggle(open, setOpen, (now) => document.getElementById(now ? "inside" : "toggle"));
  return (
    <>
      <button id="toggle" onClick={() => toggle(!open)}>
        Toggle
      </button>
      <button onClick={() => toggle(open)}>Same</button>
      <button id="inside" hidden={!open}>
        Inside
      </button>
      <button id="elsewhere">Elsewhere</button>
      <button onClick={() => setOpen(true)}>Open from elsewhere</button>
    </>
  );
}

describe("useFocusOnToggle", () => {
  it("moves focus after a toggle, not when the state changes another way", () => {
    render(<Disclosure />);
    act(() => screen.getByRole("button", { name: "Toggle" }).click());
    expect(document.activeElement?.id).toBe("inside");
    act(() => screen.getByRole("button", { name: "Toggle" }).click());
    expect(document.activeElement?.id).toBe("toggle");
  });

  it("leaves nothing standing after a call that changes nothing", () => {
    render(<Disclosure />);
    act(() => screen.getByRole("button", { name: "Same" }).click()); // closed already: no change
    document.getElementById("elsewhere")!.focus();
    act(() => {
      const opener = screen.getByRole("button", { name: "Open from elsewhere" });
      opener.dispatchEvent(new MouseEvent("click", { bubbles: true })); // opened by something else later
    });
    expect(document.activeElement?.id).toBe("elsewhere"); // focus stays where the user put it
  });
});
