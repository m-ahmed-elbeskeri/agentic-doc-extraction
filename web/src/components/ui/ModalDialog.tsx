/** A native modal <dialog>: while open the page behind is inert and focus stays inside; Escape (or the browser
 *  closing it) calls onCancel instead of closing it, and focus goes back to what had it when it opened. */
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef } from "react";

type Name =
  | { labelledBy: string; label?: never } // the id of its title
  | { label: string; labelledBy?: never }; // no visible title: its accessible name

type ModalDialogProps = Name & {
  /** Shown as a modal while true (default): a dialog mounted only while asking leaves it out. */
  open?: boolean;
  onCancel: () => void;
  /** Focused on opening (a stable ref); else the browser's choice, the first focusable element. */
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  role?: "dialog" | "alertdialog";
  describedBy?: string;
  children: ReactNode;
};

export function ModalDialog({
  open = true,
  onCancel,
  initialFocus,
  className,
  role,
  labelledBy,
  label,
  describedBy,
  children,
}: ModalDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!el.open) el.showModal();
    initialFocus?.current?.focus();
    return () => {
      el.close();
      // The dialog may have left the page, so the browser restores focus to nothing: do it here.
      if (opener?.isConnected) opener.focus();
    };
  }, [open, initialFocus]);
  return (
    <dialog
      ref={dialog}
      className={className}
      role={role}
      aria-labelledby={labelledBy}
      aria-label={label}
      aria-describedby={describedBy}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      {children}
    </dialog>
  );
}
