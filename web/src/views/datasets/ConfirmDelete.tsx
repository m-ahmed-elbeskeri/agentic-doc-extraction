/** "Delete this dataset?" as a native modal: the page behind is inert, focus starts on Cancel, Escape cancels. */
import type { ReactNode } from "react";
import { useEffect, useId, useRef } from "react";

import { SafeButton } from "@/components/SafeButton";
import { cx } from "@/lib/format";

import styles from "./ConfirmDelete.module.css";

export function ConfirmDelete({
  label,
  children,
  confirm,
  busy = false,
  onConfirm,
  onCancel,
}: {
  label: string;
  children: ReactNode; // what deleting does
  confirm: string; // the delete button's text
  busy?: boolean; // the delete is under way: one click sends one request
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const describedBy = useId();
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.showModal();
    cancel.current?.focus();
    return () => {
      el.close();
      // The dialog has left the page, so the browser restores focus to nothing: do it here.
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={cx(styles["dialog"], "alert confirm")}
      role="alertdialog"
      aria-label={label}
      aria-describedby={describedBy}
      // Escape, or the browser closing it: cancelled.
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <span id={describedBy}>{children}</span>
      <span className="row gap">
        <SafeButton type="button" className={styles["danger"]} onClick={onConfirm} off={busy} aria-busy={busy}>
          {confirm}
        </SafeButton>
        <button type="button" ref={cancel} onClick={onCancel}>
          Cancel
        </button>
      </span>
    </dialog>
  );
}
