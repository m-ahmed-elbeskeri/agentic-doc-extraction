import {
  createContext,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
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
  if (!text) return { id: undefined, on: {}, hover: {}, pop: null, description: null };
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
    /** For an element that is not focusable: the popup is a mouse extra, its text is elsewhere on the page. */
    hover: { onMouseEnter: show, onMouseLeave: hide },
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

/** One column's explanation in a table's ColumnGuide; `key` is what its header's `note` names. */
export interface ColumnNote {
  key: string;
  label: string;
  tip: string;
}

interface GuideContext {
  idOf: (key: string) => string;
  textOf: (key: string) => string | undefined;
}
const Guide = createContext<GuideContext | null>(null);

/** A table's column explanations, behind one "?" toggletip above it. The list is always on the page
 *  (hidden while closed), so each header points at its explanation with aria-describedby and a header
 *  that only explains is no tab stop. Escape closes it and returns focus to its button. */
export function ColumnGuide({ notes, children }: { notes: ColumnNote[]; children: ReactNode }) {
  const base = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const idOf = (key: string) => `${base}-note-${key}`;
  const panel = `${base}-notes`;
  // Escape closes it from anywhere while open; focus comes back to the button if it was on the guide
  // (the button, or the page after a click on the list's text), and is left alone elsewhere.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const at = document.activeElement;
      setOpen(false);
      if (!at || at === document.body || box.current?.contains(at)) button.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const context: GuideContext = { idOf, textOf: (key) => notes.find((n) => n.key === key)?.tip };
  return (
    <Guide.Provider value={context}>
      <div className={styles["guide"]} ref={box}>
        <button
          ref={button}
          type="button"
          className={styles["guide-button"]}
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((o) => !o)}
        >
          <span className={styles["guide-mark"]} aria-hidden="true">
            ?
          </span>
          What the columns mean
        </button>
        <div id={panel} className={styles["guide-panel"]} hidden={!open}>
          <dl>
            {notes.map((n) => (
              <div key={n.key}>
                <dt>{n.label}</dt>
                <dd id={idOf(n.key)}>{n.tip}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      {children}
    </Guide.Provider>
  );
}

/** A table header. Inside a ColumnGuide, `note` names its explanation there: the header is described by
 *  it, and shows it on hover as an extra. `tip` is the older form, a focusable tooltip per header. */
export function Th({
  children,
  note,
  tip,
  className,
  sort,
  onSort,
}: {
  children: ReactNode;
  note?: string;
  tip?: string;
  className?: string;
  sort?: "ascending" | "descending";
  onSort?: () => void;
}) {
  const guide = useContext(Guide);
  if (note && guide)
    return (
      <NotedTh id={guide.idOf(note)} text={guide.textOf(note)} className={className} sort={sort} onSort={onSort}>
        {children}
      </NotedTh>
    );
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

const arrow = (sort?: "ascending" | "descending") => (sort ? (sort === "descending" ? " ↓" : " ↑") : "");

/** A header described by its ColumnGuide note: a sort button when sortable (one tab stop), else plain text. */
function NotedTh({
  children,
  id,
  text,
  className,
  sort,
  onSort,
}: {
  children: ReactNode;
  id: string;
  text?: string;
  className?: string;
  sort?: "ascending" | "descending";
  onSort?: () => void;
}) {
  const t = useTip(text);
  if (onSort)
    return (
      <th className={className} aria-sort={sort}>
        <button
          type="button"
          className={cx("sort", text && styles["has-tip"])}
          onClick={onSort}
          aria-describedby={id}
          {...t.on}
        >
          {children}
          {arrow(sort)}
        </button>
        {t.pop}
      </th>
    );
  return (
    <th className={className} aria-describedby={id}>
      <span className={cx(text && styles["has-tip"])} {...t.hover}>
        {children}
      </span>
      {t.pop}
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
        {arrow(sort)}
      </button>
      {t.description}
      {t.pop}
    </th>
  );
}
