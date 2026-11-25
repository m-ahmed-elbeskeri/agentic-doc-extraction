/** A dataset's cases card: one row per case (pick one to see its pages and labels), and its critical-field patterns. */
import type { DatasetCase } from "@/api/types";
import { Empty } from "@/components/ui/Feedback";
import { gateWords } from "@/domain/gateWords";
import { rowPick } from "@/lib/a11y";
import { cx } from "@/lib/format";

import pageStyles from "./datasets.module.css";

export function CasesTable({
  cases,
  criticalFields,
  open,
  onPick,
}: {
  cases: DatasetCase[];
  criticalFields: string[];
  /** The case shown below the table. */
  open: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>Cases</h2>
        <span className="muted small">Pick one to see its pages and labels</span>
      </div>
      {cases.length === 0 ? (
        <Empty title="No cases yet">Edit the dataset to add cases.</Empty>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Case</th>
                <th>Description</th>
                <th className="num">Pages</th>
                <th className="num">Fields</th>
                <th>Offline gate</th>
                <th>Tags</th>
              </tr>
            </thead>
            <tbody>
              {cases.map((datasetCase) => {
                const gate = datasetCase.thresholds.rules;
                return (
                  <tr
                    key={datasetCase.id}
                    className={cx("clickable", open === datasetCase.id && "is-selected")}
                    aria-current={open === datasetCase.id ? "true" : undefined}
                    onClick={rowPick(() => onPick(datasetCase.id))}
                  >
                    <td className="mono small">
                      <button type="button" className="row-pick" onClick={() => onPick(datasetCase.id)}>
                        {datasetCase.id}
                      </button>
                    </td>
                    <td className="small">{datasetCase.description}</td>
                    <td className="num">{datasetCase.pages}</td>
                    <td className="num">{datasetCase.fields}</td>
                    <td className="small">
                      {gate ? gateWords({ ...gate, max_silent_errors: gate.max_silent_errors ?? null }).short : "—"}
                    </td>
                    <td className="small muted">{datasetCase.tags.join(", ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {criticalFields.length > 0 && (
        <details className={pageStyles["critical-patterns"]}>
          <summary className="small">Critical fields ({criticalFields.length} patterns)</summary>
          <div className="mono small muted">{criticalFields.join("  ")}</div>
        </details>
      )}
    </section>
  );
}
