import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DraftInput } from "./DraftInput";

const box = (value = "300", onCommit = vi.fn()) => {
  const { rerender } = render(<DraftInput aria-label="DPI" value={value} onCommit={onCommit} />);
  return { input: screen.getByRole<HTMLInputElement>("textbox", { name: "DPI" }), onCommit, rerender };
};

describe("DraftInput", () => {
  it("commits its draft on blur, not per keystroke", () => {
    const { input, onCommit } = box();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.change(input, { target: { value: "2" } });
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe("2");
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("2");
  });

  it("commits on Enter, which it keeps from submitting the form around it", () => {
    const submit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    const onCommit = vi.fn();
    render(
      <form onSubmit={submit}>
        <DraftInput aria-label="DPI" value="300" onCommit={onCommit} />
      </form>,
    );
    const input = screen.getByRole("textbox", { name: "DPI" });
    fireEvent.change(input, { target: { value: "200" } });
    const enter = fireEvent.keyDown(input, { key: "Enter" });
    expect(enter).toBe(false); // default prevented
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("200");
  });

  it("restores the value on Escape, and commits nothing after", () => {
    const { input, onCommit } = box();
    fireEvent.change(input, { target: { value: "150" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("300");
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("does nothing on Escape or another key while not editing", () => {
    const { input, onCommit } = box();
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "a" });
    expect(input.value).toBe("300");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("commits nothing when the draft is back to the value, or was never started", () => {
    const { input, onCommit } = box();
    fireEvent.keyDown(input, { key: "Enter" }); // no draft
    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.change(input, { target: { value: "300" } }); // edited back
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("shows a new value from outside once not editing", () => {
    const { input, onCommit, rerender } = box();
    rerender(<DraftInput aria-label="DPI" value="400" onCommit={onCommit} />);
    expect(input.value).toBe("400");
  });
});
