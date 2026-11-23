/** A table cell cut to one line until clicked; a button, so rowPick ignores it and keyboards can open it. */
import { useState } from "react";

import { cx } from "@/lib/format";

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
