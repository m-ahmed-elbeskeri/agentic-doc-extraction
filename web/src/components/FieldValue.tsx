/** A value read for a field, against its ground truth: one rendering for the Playground's golden
 *  diff and every run table, so they mark a mistake the same way. */
import type { FieldResult, FieldStatus } from "../api/types";
import { fmtValue } from "../lib/format";
import { DiffValue, StatusPill } from "./FieldMarks";

type Truth = Pick<FieldResult, "status" | "expected">;

/** `value` as read: a wrong one with the characters that differ from the expected value marked;
 *  with `same`, a correct one as a quiet "same" (where the expected value is shown beside it). */
export function ReadValue({ value, truth, same = false }: { value: unknown; truth?: Truth; same?: boolean }) {
  if (truth?.status === "wrong") return <DiffValue value={fmtValue(value)} expected={fmtValue(truth.expected)} />;
  if (truth?.status === "correct" && same) return <span className="muted small">same</span>;
  return <>{fmtValue(value)}</>;
}

/** A result and the value read with it ("wrong Dee"); given `truth`, a wrong value is marked. */
export function StatusValue({ status, value, truth }: { status: FieldStatus; value: unknown; truth?: Truth }) {
  return (
    <>
      <StatusPill status={status} />{" "}
      <span className="mono">
        <ReadValue value={value} truth={truth} />
      </span>
    </>
  );
}
