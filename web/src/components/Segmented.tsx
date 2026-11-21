import type { ReactNode } from "react";

import { focusAndClick, rovingKeys } from "../lib/a11y";
import { cx } from "../lib/format";
import styles from "./Segmented.module.css";

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { id: T; content: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  const keys = rovingKeys("[role=radio]", { group: "[role=radiogroup]", wrap: true, onMove: focusAndClick });
  // One Tab stop, on the checked option (the first if none is); the arrow keys move along.
  const stop = options.some((o) => o.id === value) ? value : options[0]?.id;
  return (
    // A span, so it can sit inside a line of text: `.segmented` is inline-flex wherever it is.
    <span className={styles["segmented"]} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          tabIndex={o.id === stop ? 0 : -1}
          onKeyDown={keys}
          aria-checked={value === o.id}
          className={cx(styles["segment"], value === o.id && "is-active")}
          onClick={() => onChange(o.id)}
        >
          {o.content}
        </button>
      ))}
    </span>
  );
}
