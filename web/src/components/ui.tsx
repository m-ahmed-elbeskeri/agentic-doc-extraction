import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "../format";

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={cx("tag", `tag-${tone}`)}>{children}</span>;
}

export function RadioGroup<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T;
  options: readonly { id: T; label: string; hint?: string; aside?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="options" role="radiogroup">
      {options.map((o) => (
        <label key={o.id} className={cx("option", o.id === value && "is-checked")}>
          <input type="radio" name={name} checked={o.id === value} onChange={() => onChange(o.id)} />
          <span className="option-text">
            <span className="option-label">{o.label}</span>
            {o.hint && <span className="option-hint">{o.hint}</span>}
          </span>
          {o.aside && <span className="option-aside">{o.aside}</span>}
        </label>
      ))}
    </div>
  );
}

export function ConfidenceBar({ value }: { value: number }) {
  const band = value >= 0.9 ? "high" : value >= 0.75 ? "mid" : "low";
  return (
    <div className={cx("conf", `conf-${band}`)} title={`confidence ${value.toFixed(2)}`}>
      <div className="conf-fill" style={{ width: `${Math.max(4, value * 100)}%` }} />
    </div>
  );
}

export function Dropzone({ onFile, file }: { onFile: (f: File) => void; file: File | null }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const open = () => input.current?.click();
  return (
    <div
      className={cx("dropzone", over && "is-over", file && "has-file")}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
      onClick={open}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && open()}
      role="button"
      tabIndex={0}
    >
      <input
        ref={input}
        type="file"
        accept="application/pdf"
        hidden
        onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
      />
      {file ? (
        <>
          <span className="dropzone-title">{file.name}</span>
          <span className="muted small">{(file.size / 1024).toFixed(0)} KB, click to replace</span>
        </>
      ) : (
        <>
          <span className="dropzone-title">Drop a PDF here or click to choose</span>
          <span className="muted small">Scanned or digital</span>
        </>
      )}
    </div>
  );
}

export function Spinner() {
  return <span className="spinner" aria-label="working" />;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

/**
 * A tooltip for a header or label: shows on hover and on keyboard focus, closes on Escape.
 * It is drawn on the page body with fixed coordinates, so a scrolling table cannot clip it.
 */
function useTip(text?: string) {
  const id = useId();
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const show = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const maxWidth = Math.min(320, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - maxWidth - 8));
    // Below the label unless that runs off the screen.
    setPos(r.bottom + 160 < window.innerHeight
      ? { left, top: r.bottom + 6, maxWidth }
      : { left, bottom: window.innerHeight - r.top + 6, maxWidth });
  };
  const hide = () => setPos(null);
  if (!text) return { id: undefined, on: {}, pop: null };
  return {
    id,
    on: {
      onMouseEnter: show,
      onMouseLeave: hide,
      onFocus: show,
      onBlur: hide,
      onKeyDown: (e: KeyboardEvent) => { if (e.key === "Escape") hide(); },
    },
    pop: createPortal(
      <div role="tooltip" id={id} className="tip-pop" hidden={!pos} style={pos ?? undefined}>{text}</div>,
      document.body,
    ),
  };
}

/** Inline text with a tooltip; dotted underline says there is more to read. */
export function Tip({ text, children }: { text?: string; children: ReactNode }) {
  const tip = useTip(text);
  if (!text) return <>{children}</>;
  return (
    <span className="has-tip" tabIndex={0} aria-describedby={tip.id} {...tip.on}>
      {children}
      {tip.pop}
    </span>
  );
}

/** A table header with an optional explanation and optional sorting. */
export function Th({ children, tip, className, sort, onSort }: {
  children: ReactNode;
  tip?: string;
  className?: string;
  sort?: "ascending" | "descending";
  onSort?: () => void;
}) {
  const t = useTip(tip);
  if (!onSort) return <th className={className}><Tip text={tip}>{children}</Tip></th>;
  return (
    <th className={className} aria-sort={sort}>
      <button className={cx("sort", tip && "has-tip")} onClick={onSort} aria-describedby={t.id} {...t.on}>
        {children}{sort ? (sort === "descending" ? " ↓" : " ↑") : ""}
      </button>
      {t.pop}
    </th>
  );
}

export interface MetricItem {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "good" | "warn" | "bad";
  title?: string;
}

export function MetricStrip({ items }: { items: MetricItem[] }) {
  return (
    <dl className="metrics">
      {items.map((m) => (
        <div key={m.label} className={cx("metric", m.tone && `tone-${m.tone}`)}>
          <dt><Tip text={m.title}>{m.label}</Tip></dt>
          <dd>{m.value}</dd>
          {m.sub !== undefined && <div className="metric-sub">{m.sub}</div>}
        </div>
      ))}
    </dl>
  );
}

/** A signed change in percentage points; `invert` when lower is better. */
export function Delta({ pts, invert = false, unit = "" }: { pts: number | null; invert?: boolean; unit?: string }) {
  if (pts === null) return null;
  const good = invert ? pts < 0 : pts > 0;
  return (
    <span className={cx("delta", good ? "up" : "down")}>
      {pts > 0 ? "+" : ""}
      {Math.abs(pts) >= 10 ? pts.toFixed(0) : pts.toFixed(1)}
      {unit}
    </span>
  );
}

export function TraceLinkView({ url }: { url?: string | null }) {
  if (!url) return <span className="muted">-</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      View trace
    </a>
  );
}

/** A value with the characters that differ from `expected` highlighted (common prefix/suffix kept plain). */
export function DiffValue({ value, expected }: { value: string; expected: string }) {
  if (!value || !expected || value === expected) return <>{value}</>;
  let start = 0;
  while (start < value.length && start < expected.length && value[start].toLowerCase() === expected[start].toLowerCase()) start++;
  let end = 0;
  while (
    end < value.length - start &&
    end < expected.length - start &&
    value[value.length - 1 - end].toLowerCase() === expected[expected.length - 1 - end].toLowerCase()
  )
    end++;
  const mid = value.slice(start, value.length - end);
  if (!mid) return <>{value}</>;
  return (
    <>
      {value.slice(0, start)}
      <mark className="diff">{mid}</mark>
      {value.slice(value.length - end)}
    </>
  );
}
