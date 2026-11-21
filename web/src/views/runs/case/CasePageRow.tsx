/** One field in the list beside a run case's page: its name and result, what was read, what was
 *  expected, whether a check flagged it, and B's value when comparing. */
import type { Field, FieldResult } from "../../../api/types";
import { StatusPill } from "../../../components/FieldMarks";
import { ReadValue } from "../../../components/FieldValue";
import { activate } from "../../../lib/a11y";
import { isMistake } from "../../../lib/fields";
import { cx, fmtValue } from "../../../lib/format";
import styles from "./CasePageRow.module.css";
import { FieldName } from "./FieldName";

export function CasePageRow({
  field,
  truth,
  inB,
  selected,
  silent,
  flagged,
  quarantined,
  onFocus,
}: {
  field: Field; // what the run read (or an unread area)
  truth: FieldResult | undefined; // its ground-truth result; none for a field with no label
  inB: FieldResult | undefined; // B's result, when comparing
  selected: boolean;
  silent: boolean; // a mistake no check flagged
  flagged: boolean; // a check sent it for review
  quarantined: boolean; // kept out of the output
  onFocus: (path: string) => void;
}) {
  return (
    <div
      data-path={field.path}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      className={cx(styles["case-page-row"], selected && "is-selected")}
      onClick={() => onFocus(field.path)}
      onKeyDown={activate(() => onFocus(field.path))}
    >
      <div className={styles["case-page-row-head"]}>
        <FieldName path={field.path} critical={truth?.critical} short />
        {!truth ? <span className="muted small">no label</span> : <StatusPill status={truth.status} />}
      </div>
      <div className="mono small">
        {field.missing ? (
          <span className="muted">missing: nothing read</span>
        ) : truth?.status === "missing" ? (
          <span className="muted">
            read <span className="mono">{fmtValue(field.value)}</span> but not in output
          </span>
        ) : (
          <ReadValue value={field.value} truth={truth} />
        )}
      </div>
      {truth && isMistake(truth) && (
        <div className="small muted">
          Expected <span className="mono">{fmtValue(truth.expected)}</span>
          {silent ? <span className="tone-bad">. Not flagged for review</span> : flagged ? ". Flagged for review" : ""}
        </div>
      )}
      {!field.missing && (
        <div className="small muted">
          Confidence {field.confidence.toFixed(2)}
          {quarantined ? ", not in output" : ""}
        </div>
      )}
      {inB && (
        <div className="small muted">
          B: <span className="mono">{fmtValue(inB.predicted)}</span> ({inB.status})
        </div>
      )}
    </div>
  );
}
