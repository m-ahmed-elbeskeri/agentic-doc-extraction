/** A row of page buttons: "Page 1 2 3", the current one marked. */
import type { ReactNode } from "react";

import { cx } from "../lib/format";
import styles from "./Pager.module.css";

export function Pager({
  count,
  page,
  onPage,
  className,
  describe,
  children,
}: {
  count: number;
  page: number;
  onPage: (n: number) => void;
  className?: string;
  /** What is on a page ("3 fields, 1 mistake") and extra classes for its button. */
  describe?: (n: number) => { note?: string; className?: string };
  children?: ReactNode; // after the buttons, e.g. a note on the page shown
}) {
  return (
    <div className={cx(styles["pager"], className)}>
      <span className="label">Page</span>
      {Array.from({ length: count }, (_, i) => i + 1).map((n) => {
        const d = describe?.(n) ?? {};
        return (
          <button
            key={n}
            type="button"
            className={cx("page-btn", n === page && "is-active", d.className)}
            aria-current={n === page ? "page" : undefined}
            aria-label={d.note ? `Page ${n}, ${d.note}` : `Page ${n}`}
            title={d.note}
            onClick={() => onPage(n)}
          >
            {n}
          </button>
        );
      })}
      {children}
    </div>
  );
}
