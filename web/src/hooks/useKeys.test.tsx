import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { focusAndClick, nextIndex, rovingKeys } from "../lib/a11y";
import { nth } from "../test/nth";
import { useGlobalKeys, useKeysWithin, usePageKeys } from "./useKeys";

describe("nextIndex", () => {
  it("stops at the ends, or goes round with wrap", () => {
    expect(nextIndex(0, 3, 1)).toBe(1);
    expect(nextIndex(2, 3, 1)).toBe(2);
    expect(nextIndex(0, 3, -1)).toBe(0);
    expect(nextIndex(2, 3, 1, true)).toBe(0);
    expect(nextIndex(0, 3, -1, true)).toBe(2);
  });

  it("starts at the first item from none, and has nowhere to go in an empty list", () => {
    expect(nextIndex(-1, 3, -1)).toBe(0);
    expect(nextIndex(-1, 0, 1)).toBe(-1);
  });
});

function List({ vertical, wrap }: { vertical?: boolean; wrap?: boolean }) {
  const keys = rovingKeys("button", { vertical, wrap, onMove: focusAndClick });
  return (
    <div role="toolbar" onKeyDown={keys}>
      {["a", "b", "c"].map((id) => (
        <button key={id} type="button">
          {id}
        </button>
      ))}
    </div>
  );
}

describe("rovingKeys", () => {
  it("moves focus along the items with the arrow keys", () => {
    render(<List wrap />);
    const buttons = screen.getAllByRole("button");
    const [a, c] = [nth(buttons, 0), nth(buttons, 2)];
    a.focus();
    fireEvent.keyDown(a, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(c);
    fireEvent.keyDown(c, { key: "ArrowDown" });
    expect(document.activeElement).toBe(a);
  });

  it("goes to the first and last item with Home and End", () => {
    render(<List vertical />);
    const buttons = screen.getAllByRole("button");
    const [a, b, c] = [nth(buttons, 0), nth(buttons, 1), nth(buttons, 2)];
    b.focus();
    fireEvent.keyDown(b, { key: "End" });
    expect(document.activeElement).toBe(c);
    fireEvent.keyDown(c, { key: "Home" });
    expect(document.activeElement).toBe(a);
  });

  it("keeps Home and End within the row in a grid", () => {
    const keys = rovingKeys("button", { rows: "[role=row]", onMove: (item) => item.focus() });
    render(
      <div role="grid" tabIndex={-1} onKeyDown={keys}>
        {[
          ["a1", "a2", "a3"],
          ["b1", "b2", "b3"],
        ].map((row) => (
          <div role="row" key={row[0]}>
            {row.map((id) => (
              <button key={id} type="button">
                {id}
              </button>
            ))}
          </div>
        ))}
      </div>,
    );
    const b2 = screen.getByRole("button", { name: "b2" });
    b2.focus();
    fireEvent.keyDown(b2, { key: "Home" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "b1" }));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "b3" }));
  });

  it("leaves left and right alone in a vertical list", () => {
    render(<List vertical />);
    const buttons = screen.getAllByRole("button");
    const [a, b] = [nth(buttons, 0), nth(buttons, 1)];
    a.focus();
    expect(fireEvent.keyDown(a, { key: "ArrowRight" })).toBe(true); // not prevented: the page's
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: "ArrowDown" });
    expect(document.activeElement).toBe(b);
  });
});

function Region({ onKey, children }: { onKey: (key: string) => void; children?: ReactNode }) {
  const ref = useKeysWithin((e) => {
    onKey(e.key);
    e.preventDefault();
  });
  return (
    <div ref={ref}>
      <button type="button">in</button>
      {children}
    </div>
  );
}

describe("useKeysWithin", () => {
  it("listens once for as long as its element is rendered, with the handler as last rendered", () => {
    const added = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Region onKey={first} />);
    rerender(<Region onKey={second} />);
    rerender(<Region onKey={second} />);
    const region = screen.getByRole("button", { name: "in" }).parentElement;
    const onRegion = added.mock.calls.filter(([type], i) => type === "keydown" && added.mock.contexts[i] === region);
    expect(onRegion).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole("button", { name: "in" }), { key: "ArrowRight" });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith("ArrowRight");
  });

  it("hears a key once: a region inside another with the same shortcut takes it", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Region onKey={outer}>
        <Region onKey={inner} />
      </Region>,
    );
    const buttons = screen.getAllByRole("button");
    const [outside, inside] = [nth(buttons, 0), nth(buttons, 1)];
    fireEvent.keyDown(inside, { key: "ArrowRight" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(outside, { key: "ArrowRight" });
    expect(outer).toHaveBeenCalledTimes(1);
  });
});

function Pages({
  page,
  count,
  onPage,
  children,
}: {
  page: number;
  count: number;
  onPage: (n: number) => void;
  children?: ReactNode;
}) {
  const ref = usePageKeys(page, count, onPage);
  return (
    <div ref={ref}>
      <button type="button">page {page}</button>
      {children}
    </div>
  );
}

describe("usePageKeys", () => {
  it("turns the page once, by the innermost document, and not past either end", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Pages page={1} count={3} onPage={outer}>
        <Pages page={2} count={2} onPage={inner} />
      </Pages>,
    );
    const inside = screen.getByRole("button", { name: "page 2" });
    fireEvent.keyDown(inside, { key: "ArrowLeft" });
    expect(inner).toHaveBeenCalledWith(1);
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(inside, { key: "ArrowRight" }); // the last page: the outer one may turn instead
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).toHaveBeenCalledWith(2);
    fireEvent.keyDown(screen.getByRole("button", { name: "page 1" }), { key: "ArrowLeft" });
    expect(outer).toHaveBeenCalledTimes(1);
  });
});

function Shortcuts({ onKey }: { onKey: (key: string) => void }) {
  useGlobalKeys((e) => onKey(e.key));
  return <dialog>A question</dialog>;
}

describe("useGlobalKeys", () => {
  it("hears the page's keys, but none while a dialog is open over it", () => {
    const onKey = vi.fn();
    render(<Shortcuts onKey={onKey} />);
    fireEvent.keyDown(document.body, { key: "j" });
    expect(onKey).toHaveBeenCalledWith("j");
    document.querySelector("dialog")!.setAttribute("open", "");
    fireEvent.keyDown(document.body, { key: "k" });
    expect(onKey).toHaveBeenCalledTimes(1);
  });
});
