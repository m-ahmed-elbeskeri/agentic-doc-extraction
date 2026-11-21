/** Tooltips for labels and table headers, and the header that sorts a table. */
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";

import { cx } from "../lib/format";
import styles from "./Tip.module.css";

/**
 * A tooltip for a header or label: shows on hover and on keyboard focus, closes on Escape. Its
 * text is always on the page, visually hidden beside the trigger, which it describes
 * (aria-describedby), so a screen reader has the description whether or not it is shown. The
 * popup people see is drawn on the page body with fixed coordinates, so a scrolling table cannot
 * clip it, and only while shown; it is aria-hidden, the description being the hidden text.
 */
function useTip(text?: string) {
  const id = useId();
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const show = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const maxWidth = Math.min(320, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - maxWidth - 8));
    // Below the label unless that runs off the screen.
    setPos(
      r.bottom + 160 < window.innerHeight
        ? { left, top: r.bottom + 6, maxWidth }
        : { left, bottom: window.innerHeight - r.top + 6, maxWidth },
    );
  };
  const hide = () => setPos(null);
  // Fixed coordinates stay put while the page or a table scrolls: hide rather than float away
  // from the label. Captured, so a scroll inside any element counts too.
  const shown = pos !== null;
  useEffect(() => {
    if (!shown) return;
    const onScroll = () => setPos(null);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, [shown]);
  if (!text) return { id: undefined, on: {}, pop: null, description: null };
  return {
    id,
    on: {
      onMouseEnter: show,
      onMouseLeave: hide,
      onFocus: show,
      onBlur: hide,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === "Escape") hide();
      },
    },
    pop: pos
      ? createPortal(
          <div className={styles["tip-pop"]} style={pos} aria-hidden="true" data-tip-pop>
            {text}
          </div>,
          document.body,
        )
      : null,
    description: (
      <span id={id} className="sr-only">
        {text}
      </span>
    ),
  };
}

/** Inline text with a tooltip; dotted underline says there is more to read. */
export function Tip({ text, children }: { text?: string; children: ReactNode }) {
  const tip = useTip(text);
  if (!text) return <>{children}</>;
  // The description beside the trigger, not in it: inside, it would join the button's name.
  return (
    <>
      <button
        type="button"
        className={cx(styles["tip-trigger"], styles["has-tip"])}
        aria-describedby={tip.id}
        {...tip.on}
      >
        {children}
        {tip.pop}
      </button>
      {tip.description}
    </>
  );
}

/** A table header with an optional explanation and optional sorting. */
export function Th({
  children,
  tip,
  className,
  sort,
  onSort,
}: {
  children: ReactNode;
  tip?: string;
  className?: string;
  sort?: "ascending" | "descending";
  onSort?: () => void;
}) {
  if (onSort)
    return (
      <SortTh tip={tip} className={className} sort={sort} onSort={onSort}>
        {children}
      </SortTh>
    );
  return (
    <th className={className}>
      <Tip text={tip}>{children}</Tip>
    </th>
  );
}

/** A sortable header: the sort button itself carries the tooltip. */
function SortTh({
  children,
  tip,
  className,
  sort,
  onSort,
}: {
  children: ReactNode;
  tip?: string;
  className?: string;
  sort?: "ascending" | "descending";
  onSort: () => void;
}) {
  const t = useTip(tip);
  return (
    <th className={className} aria-sort={sort}>
      <button
        type="button"
        className={cx("sort", tip && styles["has-tip"])}
        onClick={onSort}
        aria-describedby={t.id}
        {...t.on}
      >
        {children}
        {sort ? (sort === "descending" ? " ↓" : " ↑") : ""}
      </button>
      {t.description}
      {t.pop}
    </th>
  );
}
