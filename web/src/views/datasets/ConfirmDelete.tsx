/** "Delete this dataset?" as a native modal: the page behind is inert, focus starts on Cancel, Escape cancels. */
import type { ReactNode } from "react";
import { useId, useRef } from "react";

import { ModalDialog } from "@/components/ModalDialog";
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
  const cancel = useRef<HTMLButtonElement>(null);
  const describedBy = useId();
  return (
    <ModalDialog
      className={cx(styles["dialog"], "alert confirm")}
      role="alertdialog"
      label={label}
      describedBy={describedBy}
      initialFocus={cancel}
      onCancel={onCancel}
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
    </ModalDialog>
  );
}
