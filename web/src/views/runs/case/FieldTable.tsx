import { Fragment } from "react";

import type { FieldResult } from "@/api/types";
import { StatusPill } from "@/components/domain/FieldMarks";
import { ReadValue, StatusValue } from "@/components/domain/FieldValue";
import type { ColumnNote } from "@/components/ui/Tip";
import { ColumnGuide, Th } from "@/components/ui/Tip";
import { useLabels } from "@/hooks/useLabels";
import { rowPick } from "@/lib/a11y";
import { cx, fmtValue } from "@/lib/format";

import styles from "./case.module.css";
import type { CaseLens } from "./CaseReport";

/** Fields against ground truth; clicking a row (or its name button) focuses it, Locate shows it on the page. */
export function FieldTable({ rows, lens, grouped }: { rows: FieldResult[]; lens: CaseLens; grouped?: boolean }) {
  const { groupOf, labelOf, fieldTitle } = useLabels();
  const { silent, flagged, focus, inB, bTitle, onSelect, onPage } = lens;
  const review = (f: FieldResult) =>
    silent.has(f.path) ? (
      <span className="status status-silent" title="A mistake no check flagged: nobody would be asked to look at it">
        silent error
      </span>
    ) : flagged.has(f.path) ? (
      <span className="status status-flagged">flagged</span>
    ) : f.status === "correct" ? (
      ""
    ) : (
      <span className="null" title="Not recorded: this run predates review metrics">
        —
      </span>
    );
  const anyReview = rows.some((f) => f.status !== "correct" || flagged.has(f.path));
  const columns = 5 + (anyReview ? 1 : 0) + (inB ? 1 : 0); // field, expected, extracted, result, locate
  const notes: ColumnNote[] = [
    { key: "field", label: "Field", tip: "The form field, as section and field name." },
    {
      key: "expected",
      label: "Expected",
      tip: "The value in the ground truth, the hand-labelled golden file for this case.",
    },
    { key: "extracted", label: "Extracted", tip: "What this run read from the page." },
    {
      key: "result",
      label: "Result",
      tip: "Correct: matches the ground truth. Wrong: a different value. Missing: nothing read where a value is expected. Unexpected: a value read where the ground truth is empty.",
    },
    ...(anyReview
      ? [
          {
            key: "review",
            label: "Review",
            tip: "Whether any check asked a person to look at this field. A silent error is a mistake no check caught.",
          },
        ]
      : []),
    ...(inB
      ? [{ key: "b", label: bTitle ?? "B", tip: `The value ${bTitle ?? "the compared run (B)"} read for this field.` }]
      : []),
  ];
  return (
    <ColumnGuide notes={notes}>
      <div className="table-scroll">
        <table className={cx(styles["field-table"], "table")}>
          <thead>
            <tr>
              <Th note="field">Field</Th>
              <Th note="expected">Expected</Th>
              <Th note="extracted">Extracted</Th>
              <Th note="result">Result</Th>
              {anyReview && <Th note="review">Review</Th>}
              {inB && (
                <Th className={styles["b-col"]} note="b">
                  {bTitle ?? "B"}
                </Th>
              )}
              <th>
                <span className="sr-only">Show on the page</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f, i) => {
              const group = groupOf(f.path);
              const before = rows[i - 1];
              const b = inB?.get(f.path);
              return (
                <Fragment key={f.path}>
                  {grouped && (!before || groupOf(before.path) !== group) && (
                    <tr className={styles["group-row"]}>
                      <th colSpan={columns} scope="colgroup" data-section={group}>
                        {group}
                      </th>
                    </tr>
                  )}
                  <tr
                    data-path={f.path}
                    aria-current={focus === f.path ? "true" : undefined}
                    onClick={rowPick(() => onSelect(f.path))}
                    className={cx(
                      styles["selectable"],
                      focus === f.path && "is-selected",
                      f.status === "correct" && styles["is-correct"],
                      silent.has(f.path) && styles["is-silent"],
                    )}
                  >
                    <td>
                      <button type="button" className="row-pick" title={f.path} onClick={() => onSelect(f.path)}>
                        {grouped ? labelOf(f.path) : fieldTitle(f.path)}
                        {f.critical && <span className="crit">critical</span>}
                      </button>
                    </td>
                    <td className={cx(styles["value"], "mono")}>{fmtValue(f.expected)}</td>
                    <td className={cx(styles["value"], "mono")}>
                      <ReadValue value={f.predicted} truth={f} same />
                    </td>
                    <td>
                      <StatusPill status={f.status} />
                    </td>
                    {anyReview && <td className="small nowrap">{review(f)}</td>}
                    {inB && (
                      <td className="small nowrap">
                        {b ? (
                          // Compared as shown: values read from JSON are new objects on every load.
                          b.status === f.status && fmtValue(b.predicted) === fmtValue(f.predicted) ? (
                            <span className="muted">same</span>
                          ) : (
                            <StatusValue status={b.status} value={b.predicted} />
                          )
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                    <td className={styles["row-action"]}>
                      <button
                        type="button"
                        className={cx(styles["row-locate"], "small")}
                        onClick={() => onPage(f.path)}
                        aria-label={`Locate ${labelOf(f.path)} on the page`}
                      >
                        ⌖ Locate
                      </button>
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </ColumnGuide>
  );
}
