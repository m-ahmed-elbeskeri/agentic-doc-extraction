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

describe("ConfirmDelete, while it runs and after", () => {
  it("sends nothing more while the delete is under way, saying so", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDelete label="Delete?" confirm="Delete dataset" busy onConfirm={onConfirm} onCancel={() => {}}>
        Gone for good.
      </ConfirmDelete>,
    );
    const confirm = screen.getByRole("button", { name: "Delete dataset" });
    expect(confirm.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Delete?" }).getAttribute("aria-describedby")).toBe(
      screen.getByText("Gone for good.").id,
    );
  });

  it("gives focus to nothing when what opened it left the page as the dialog closed", () => {
    function Gone() {
      const [open, setOpen] = useState(false);
      const [opener, setOpener] = useState(true);
      return (
        <>
          {opener && (
            <button type="button" onClick={() => setOpen(true)}>
              Delete
            </button>
          )}
          {open && (
            <ConfirmDelete
              label="Delete?"
              confirm="Delete dataset"
              onConfirm={() => {}}
              onCancel={() => {
                setOpen(false);
                setOpener(false); // the page drops the button as the dialog closes
              }}
            >
              x
            </ConfirmDelete>
          )}
        </>
      );
    }
    render(<Gone />);
    const opener = screen.getByRole("button", { name: "Delete" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(opener.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it("opens with nothing to give focus back to when no element had it", () => {
    function FromSvg() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <svg tabIndex={0} data-testid="opener" onClick={() => setOpen(true)} />
          {open && (
            <ConfirmDelete
              label="Delete?"
              confirm="Delete dataset"
              onConfirm={() => {}}
              onCancel={() => setOpen(false)}
            >
              x
            </ConfirmDelete>
          )}
        </>
      );
    }
    render(<FromSvg />);
    const opener = screen.getByTestId("opener");
    opener.focus();
    expect(document.activeElement).toBe(opener); // an SVG element: not an HTMLElement to restore
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).not.toBe(opener);
  });
});
