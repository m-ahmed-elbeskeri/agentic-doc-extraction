import type { FieldStatus } from "@/api/types";
import { confidenceBand } from "@/lib/confidence";
import { diffParts } from "@/lib/diff";
import { cx } from "@/lib/format";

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

/** A result against ground truth; "correct" is quiet text unless `always` asks for the pill too. */
export function StatusPill({ status, always = false }: { status: FieldStatus; always?: boolean }) {
  if (status === "correct" && !always) return <span className="muted small">correct</span>;
  return <span className={cx("status", `status-${status}`)}>{status}</span>;
}
