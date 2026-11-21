/** How a field's result reads: its confidence, its status against ground truth, what differs. */
import type { FieldStatus } from "../api/types";
import { diffParts } from "../lib/diff";
import { confidenceBand, cx } from "../lib/format";

export function ConfidenceBar({ value }: { value: number }) {
  const band = confidenceBand(value);
  return (
    <div className={cx("conf", `conf-${band}`)} title={`confidence ${value.toFixed(2)}`}>
      <div className="conf-fill" style={{ width: `${Math.max(4, value * 100)}%` }} />
    </div>
  );
}

/** A value with the characters that differ from `expected` highlighted (common prefix/suffix kept plain). */
export function DiffValue({ value, expected }: { value: string; expected: string }) {
  const d = diffParts(value, expected);
  if (!d) return <>{value}</>;
  return (
    <>
      {d.before}
      <mark className="diff">{d.changed}</mark>
      {d.after}
    </>
  );
}

/** A field's result against ground truth. "correct" is quiet text unless `always` asks for the
 *  pill too (in lists where every row shows one). */
export function StatusPill({ status, always = false }: { status: FieldStatus; always?: boolean }) {
  if (status === "correct" && !always) return <span className="muted small">correct</span>;
  return <span className={cx("status", `status-${status}`)}>{status}</span>;
}
