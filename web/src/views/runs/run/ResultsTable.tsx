/** Every metric, case by case, with a totals row and changes against B. The columns are
 *  CASE_METRICS (./caseColumns.ts); this file only lays them out. */
import type { CaseThresholds, EvalResult } from "../../../api/types";
import { NA, TraceLinkView } from "../../../components/RunMarks";
import { PassTag, Tag, VerdictTag } from "../../../components/Tag";
import { Th } from "../../../components/Tip";
import { rowPick } from "../../../lib/a11y";
import { cx } from "../../../lib/format";
import { caseName } from "../../../lib/labels";
import type { Totals } from "../../../lib/metrics/figures";
import { caseFigures, totals } from "../../../lib/metrics/figures";
import { go } from "../../../lib/routes";
import { gateWords, thresholdsOf } from "../gates/gates";
import { CASE_METRICS } from "./caseColumns";
import { DeltaOnly, MetricChange } from "./Delta";
import styles from "./ResultsTable.module.css";

/** One row's metric cells; `before` is B's figures for the same row, when comparing. */
function MetricCells({ now, before, gate }: { now: Totals; before?: Totals; gate?: CaseThresholds | null }) {
  return CASE_METRICS.map((m) => {
    const value = m.value(now);
    const low = gate && m.gateMin && value !== null && value < m.gateMin(gate);
    return (
      <td key={m.key} className={cx("num", m.strong && styles["strong"], low && "tone-bad", m.tone?.(now))}>
        {m.format(now) ?? NA}
        <MetricChange m={m} now={now} before={before} />
      </td>
    );
  });
}

export function ResultsTable({
  run,
  compare,
  caseLink,
}: {
  run: EvalResult;
  compare: EvalResult | null;
  /** Where a case's document is shown with the run's boxes on it: its name links there, and a
   *  double click anywhere on its row goes there too. */
  caseLink?: (caseId: string) => string;
}) {
  const traces = run.cases.some((c) => c.trace?.url);
  return (
    <div className="table-scroll">
      <table className={cx("results", "table")}>
        <thead>
          <tr>
            <Th tip="A document in the dataset, with its hand-labelled ground truth.">Case</Th>
            <Th tip="The minimums this case must meet in this mode, and whether it did. A miss is shown in red.">
              Gate
            </Th>
            {CASE_METRICS.map((m) => (
              <Th key={m.key} className={cx("num", m.thClass)} tip={m.tip}>
                {m.label}
              </Th>
            ))}
            {traces && (
              <Th tip="The run's trace in your tracing tool: every agent step, prompt and model call.">Trace</Th>
            )}
          </tr>
        </thead>
        <DeltaOnly.Provider value={true}>
          <tbody>
            {run.cases.length > 1 && (
              <tr className={styles["totals"]}>
                <td>
                  All cases<div className="muted small">mean of rates, sum of counts</div>
                </td>
                <td>
                  <VerdictTag run={run} />
                </td>
                <MetricCells now={totals(run.cases)} before={compare ? totals(compare.cases) : undefined} />
                {traces && <td />}
              </tr>
            )}
            {run.cases.map((c) => {
              const p = compare?.cases.find((x) => x.id === c.id);
              // The limits the run recorded for the case (none: not gated, or an older run).
              const gate = thresholdsOf(c);
              const words = gate && gateWords(gate);
              return (
                <tr
                  key={c.id}
                  className={cx(caseLink && "openable")}
                  onDoubleClick={caseLink && rowPick(() => go(caseLink(c.id)))}
                >
                  <td>
                    {caseLink ? (
                      <a href={caseLink(c.id)} title="Open its pages, with this run's boxes on them">
                        {caseName(c.id)}
                      </a>
                    ) : (
                      caseName(c.id)
                    )}
                    <div className="muted small mono">{c.id}</div>
                  </td>
                  <td>
                    {c.gate === null ? <Tag>no gate</Tag> : <PassTag passed={c.passed} />}
                    {words && (
                      <div className={cx(styles["gate-rule"], "small muted")} title={words.full}>
                        {words.short}
                      </div>
                    )}
                  </td>
                  <MetricCells now={caseFigures(c)} before={p && caseFigures(p)} gate={gate} />
                  {traces && (
                    <td>
                      <TraceLinkView url={c.trace?.url} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </DeltaOnly.Provider>
      </table>
    </div>
  );
}
