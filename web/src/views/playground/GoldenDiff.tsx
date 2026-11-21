/** The extraction against ground truth, when the file is in a dataset. */
import type { ExtractResponse, FieldStatus } from "../../api/types";
import { Empty } from "../../components/feedback";
import { StatusPill } from "../../components/FieldMarks";
import { ReadValue } from "../../components/FieldValue";
import { useLabels } from "../../hooks/useLabels";
import { rowPick } from "../../lib/a11y";
import { STATUSES } from "../../lib/fields";
import { cx, fmtValue, pct } from "../../lib/format";
import styles from "./GoldenDiff.module.css";

// The mistakes first, in the usual order of results, then the correct fields.
const rank = (s: FieldStatus) => (s === "correct" ? STATUSES.length : STATUSES.indexOf(s));

export function GoldenDiff({ result, onSelect }: { result: ExtractResponse; onSelect: (p: string) => void }) {
  const { fieldTitle } = useLabels();
  if (!result.golden)
    return (
      <Empty title="No ground truth for this file">
        Only files in a dataset can be scored. Save this one as a labelled case to score its next runs.
      </Empty>
    );
  const g = result.golden.metrics;
  const rows = [...result.golden.fields].sort((a, b) => rank(a.status) - rank(b.status));
  return (
    <>
      <div className={cx(styles["golden-summary"], "small")}>
        <b>F1 {pct(g.f1)}</b>
        {STATUSES.map((s) => (
          <span key={s} className={`status-${s}`}>
            <b>{g[s]}</b> {s}
          </span>
        ))}
      </div>
      <table className={cx(styles["golden-table"], "table")}>
        <colgroup>
          <col className={styles["c-field"]} />
          <col className={styles["c-val"]} />
          <col className={styles["c-val"]} />
          <col className={styles["c-res"]} />
        </colgroup>
        <thead>
          <tr>
            <th>Field</th>
            <th>Expected</th>
            <th>Extracted</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.path} className="clickable" onClick={rowPick(() => onSelect(f.path))}>
              <td>
                <button type="button" className="row-pick" onClick={() => onSelect(f.path)}>
                  {fieldTitle(f.path)}
                  {f.critical && <span className="crit">critical</span>}
                </button>
              </td>
              <td className="mono small">{fmtValue(f.expected)}</td>
              <td className="mono small">
                <ReadValue value={f.predicted} truth={f} />
              </td>
              <td>
                <StatusPill status={f.status} always />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
