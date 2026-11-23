/** When comparing: the fields whose result differs between this run (A) and B. */
import { StatusValue } from "@/components/domain/FieldValue";
import type { ColumnNote } from "@/components/ui/Tip";
import { ColumnGuide, Th } from "@/components/ui/Tip";
import { useLabels } from "@/hooks/useLabels";
import { cx, fmtValue } from "@/lib/format";

import styles from "./case.module.css";
import type { Changed } from "./caseFields";
import { FieldName } from "./FieldName";

export function ChangedTable({
  changed,
  titles,
  onPage,
}: {
  changed: Changed[];
  titles: { now: string; before: string } | null;
  onPage: (path: string) => void;
}) {
  const { fieldTitle } = useLabels();
  if (!changed.length)
    return <div className={cx(styles["case-empty"], "muted small")}>No field changed result against B.</div>;
  const notes: ColumnNote[] = [
    { key: "field", label: "Field", tip: "The form field, as section and field name." },
    {
      key: "expected",
      label: "Expected",
      tip: "The value in the ground truth, the hand-labelled golden file for this case.",
    },
    { key: "now", label: titles?.now ?? "A", tip: "What this run read." },
    { key: "before", label: titles?.before ?? "B", tip: "What the run you are comparing against read." },
  ];
  return (
    <ColumnGuide notes={notes}>
      <div className="table-scroll">
        <table className={cx(styles["field-table"], "table")}>
          <thead>
            <tr>
              <Th note="field">Field</Th>
              <Th note="expected">Expected</Th>
              <Th note="now">{titles?.now}</Th>
              <Th note="before">{titles?.before}</Th>
              <th>
                <span className="sr-only">Show on the page</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {changed.map(({ f, before }) => (
              <tr key={f.path} data-path={f.path}>
                <td>
                  <FieldName path={f.path} critical={f.critical} short />
                </td>
                <td className="mono small">{fmtValue(f.expected)}</td>
                <td className="small">
                  <StatusValue status={f.status} value={f.predicted} truth={f} />
                </td>
                <td className="small">
                  {before ? <StatusValue status={before.status} value={before.predicted} /> : "—"}
                </td>
                <td className={styles["row-action"]}>
                  <button
                    type="button"
                    className={cx(styles["row-locate"], "small")}
                    onClick={() => onPage(f.path)}
                    aria-label={`Locate ${fieldTitle(f.path)} on the page`}
                    title="Locate on the page"
                  >
                    ⌖ Locate
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ColumnGuide>
  );
}
