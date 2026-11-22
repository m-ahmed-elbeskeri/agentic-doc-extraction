import type { FieldResult, FieldStatus } from "@/api/types";
import { fmtValue } from "@/lib/format";

import { DiffValue, StatusPill } from "./FieldMarks";

type Truth = Pick<FieldResult, "status" | "expected">;

/** `value` as read, a wrong one with differing characters marked; with `same`, a correct one as "same". */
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
