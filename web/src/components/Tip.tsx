import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";

import { cx } from "@/lib/format";

import styles from "./Tip.module.css";

/** Hover/focus tooltip, closed by Escape. Its text is visually hidden beside the trigger (aria-describedby);
 *  the visible popup is aria-hidden and fixed on the body, so a scrolling table cannot clip it. */
function useTip(text?: string) {
  const id = useId();
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const show = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const maxWidth = Math.min(320, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - maxWidth - 8));
    setPos(
      r.bottom + 160 < window.innerHeight
        ? { left, top: r.bottom + 6, maxWidth }
        : { left, bottom: window.innerHeight - r.top + 6, maxWidth },
    );
  };
  const hide = () => setPos(null);
  // A fixed popup would float away on scroll: hide it. Captured, so inner scrolls count too.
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
