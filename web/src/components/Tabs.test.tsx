import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { Segmented } from "./Segmented";

function Zoom() {
  const [fit, setFit] = useState<"page" | "width">("width");
  return (
    <Segmented
      label="Zoom"
      value={fit}
      onChange={setFit}
      options={[
        { id: "page", content: "Fit page" },
        { id: "width", content: "Fit width" },
      ]}
    />
  );
}

describe("Segmented", () => {
  it("is one Tab stop, on the checked option", () => {
    render(<Zoom />);
    const [page, width] = screen.getAllByRole("radio");
    expect(width?.tabIndex).toBe(0);
    expect(page?.tabIndex).toBe(-1);
  });

  it("moves and checks with the arrow keys, wrapping at the ends", () => {
    render(<Zoom />);
    const width = screen.getByRole("radio", { name: "Fit width" });
    fireEvent.keyDown(width, { key: "ArrowRight" });
    const page = screen.getByRole("radio", { name: "Fit page" });
    expect(page.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(page);
    expect(page.tabIndex).toBe(0);
  });
});
