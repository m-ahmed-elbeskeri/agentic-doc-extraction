import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { Segmented } from "./Segmented";
import { Tabs } from "./Tabs";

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

/** Three tabs in a row, or down the side with `vertical`. */
function Three({ vertical = false }: { vertical?: boolean }) {
  const [tab, setTab] = useState<"a" | "b" | "c">("a");
  return (
    <Tabs
      label="Views"
      vertical={vertical}
      selected={tab}
      onSelect={(id) => setTab(id)}
      items={[
        { id: "a", content: "A" },
        { id: "b", content: "B" },
        { id: "c", content: "C" },
      ]}
    />
  );
}
const selectedTab = () => screen.getByRole("tab", { selected: true }).textContent;

describe("Tabs", () => {
  it("moves a row of tabs with Left and Right only, leaving Up and Down to the page", () => {
    render(<Three />);
    const a = screen.getByRole("tab", { name: "A" });
    fireEvent.keyDown(a, { key: "ArrowDown" });
    fireEvent.keyDown(a, { key: "ArrowUp" });
    expect(selectedTab()).toBe("A");
    fireEvent.keyDown(a, { key: "ArrowRight" });
    expect(selectedTab()).toBe("B");
    fireEvent.keyDown(screen.getByRole("tab", { name: "B" }), { key: "End" });
    expect(selectedTab()).toBe("C");
  });

  it("moves tabs down the side with Up and Down only", () => {
    render(<Three vertical />);
    expect(screen.getByRole("tablist").getAttribute("aria-orientation")).toBe("vertical");
    const a = screen.getByRole("tab", { name: "A" });
    fireEvent.keyDown(a, { key: "ArrowRight" });
    expect(selectedTab()).toBe("A");
    fireEvent.keyDown(a, { key: "ArrowDown" });
    expect(selectedTab()).toBe("B");
  });
});
