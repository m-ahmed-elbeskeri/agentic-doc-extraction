import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Dropzone } from "./Dropzone";

const drop = (target: Element, file: File) => fireEvent.drop(target, { dataTransfer: { files: [file] } });

describe("Dropzone", () => {
  it("takes a dropped PDF and refuses anything else, saying why", () => {
    const onFile = vi.fn();
    render(<Dropzone onFile={onFile} file={null} />);
    const zone = screen.getByRole("button", { name: /Drop a PDF/ });
    drop(zone, new File(["x"], "notes.txt", { type: "text/plain" }));
    expect(onFile).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("notes.txt is not a PDF. Drop a PDF instead.");
    // Beside the button, not inside it, and the button points to it.
    expect(zone.contains(screen.getByRole("alert"))).toBe(false);
    expect(zone.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(screen.getByRole("button", { name: /Drop a PDF/, description: /not a PDF/ })).toBe(zone);

    const pdf = new File(["%PDF"], "form.pdf", { type: "application/pdf" });
    drop(zone, pdf);
    expect(onFile).toHaveBeenCalledWith(pdf);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(zone.hasAttribute("aria-describedby")).toBe(false);
  });

  it("opens the file chooser once: the input's own click does not reach the zone", () => {
    render(<Dropzone onFile={() => {}} file={null} />);
    const input = document.querySelector<HTMLInputElement>("input[type=file]");
    if (!input) throw new Error("expected the file input");
    const chooser = vi.spyOn(input, "click");
    fireEvent.click(screen.getByRole("button", { name: /Drop a PDF/ }));
    expect(chooser).toHaveBeenCalledTimes(1);
    fireEvent.click(input); // as the browser's own click on the input
    expect(chooser).toHaveBeenCalledTimes(1);
  });

  it("takes the same file chosen twice: the input is emptied after each choice", async () => {
    const user = userEvent.setup();
    const onFile = vi.fn();
    render(<Dropzone onFile={onFile} file={null} />);
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    const pdf = new File(["%PDF"], "form.pdf", { type: "application/pdf" });
    await user.upload(input, pdf);
    expect(input.value).toBe("");
    await user.upload(input, pdf);
    expect(onFile).toHaveBeenCalledTimes(2);
  });

  it("stays marked while a file is dragged over its own text, until it leaves the zone", () => {
    render(<Dropzone onFile={() => {}} file={null} />);
    const zone = screen.getByRole("button", { name: /Drop a PDF/ });
    const inside = zone.querySelector("*")!;
    fireEvent.dragOver(zone);
    const marked = zone.className;
    // jsdom has no DragEvent to carry relatedTarget: a MouseEvent of the same type does.
    const leave = (to: Element) =>
      zone.dispatchEvent(new MouseEvent("dragleave", { bubbles: true, relatedTarget: to }));
    act(() => void leave(inside)); // onto a child: still over the zone
    expect(zone.className).toBe(marked);
    act(() => void leave(document.body));
    expect(zone.className).not.toBe(marked);
  });
});
