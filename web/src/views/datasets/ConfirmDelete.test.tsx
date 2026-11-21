import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ConfirmDelete } from "./ConfirmDelete";

function Page({ onConfirm = () => {} }: { onConfirm?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Delete
      </button>
      {open && (
        <ConfirmDelete
          label="Delete this dataset?"
          confirm="Delete dataset"
          onConfirm={onConfirm}
          onCancel={() => setOpen(false)}
        >
          This removes scans.yaml.
        </ConfirmDelete>
      )}
    </>
  );
}

describe("ConfirmDelete", () => {
  it("opens as a modal dialog with focus on Cancel, the safe answer", () => {
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete this dataset?" });
    expect(dialog.tagName).toBe("DIALOG");
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("is cancelled by Escape, and gives focus back to what opened it", () => {
    render(<Page />);
    const opener = screen.getByRole("button", { name: "Delete" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("alertdialog");
    fireEvent(dialog, new Event("cancel", { cancelable: true })); // what Escape fires on a modal
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("deletes only on its own button", () => {
    const onConfirm = vi.fn();
    render(<Page onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
