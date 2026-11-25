/** A field in the list beside a case's page: name, result, read vs expected, flag, and B's value.
 *  Unscored (another run of a document evaluated several times): name, value read and the label, no result. */
import type { Field, FieldResult } from "@/api/types";
import { StatusPill } from "@/components/domain/FieldMarks";
import { ReadValue } from "@/components/domain/FieldValue";
import { isMistake } from "@/domain/fields";
import { activate } from "@/lib/a11y";
import { cx, fmtValue } from "@/lib/format";

import styles from "./CasePageRow.module.css";
import { FieldName } from "./FieldName";

export function CasePageRow({
  field,
  truth: label,
  scored = true,
  inB,
  selected,
  silent,
  flagged,
  quarantined,
  onFocus,
}: {
  field: Field; // what the run read (or an unread area)
  truth: FieldResult | undefined; // its ground-truth result; none for a field with no label
  scored?: boolean; // false: `truth` is the shown run's, so only its expected value applies here
  inB: FieldResult | undefined; // B's result, when comparing
  selected: boolean;
  silent: boolean; // a mistake no check flagged
  flagged: boolean; // a check sent it for review
  quarantined: boolean; // kept out of the output
  onFocus: (path: string) => void;
}) {
  const truth = scored ? label : undefined; // the result, when it is this run's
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
        {!label ? <span className="muted small">no label</span> : truth && <StatusPill status={truth.status} />}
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
      {!scored && label && (
        <div className="small muted">
          Expected <span className="mono">{fmtValue(label.expected)}</span>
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
