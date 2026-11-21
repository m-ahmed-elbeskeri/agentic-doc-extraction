/** A long cell in a list table, kept to one line (cut with an ellipsis) until it is clicked:
 *  then the whole text shows in place. A button, so the row's own click (rowPick) leaves it
 *  alone, and keyboards can open it too. Text short enough to fit is plain text. */
import { useState } from "react";

import { cx } from "../lib/format";

export function ExpandText({ text, min = 48, className }: { text: string; min?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= min) return <span className={cx("expand-text", className)}>{text}</span>;
  return (
    <button
      type="button"
      className={cx("expand-text is-long", open && "is-open", className)}
      aria-expanded={open}
      title={open ? undefined : text}
      onClick={() => setOpen(!open)}
    >
      {text}
    </button>
  );
}
