/** Every metric, case by case, with totals and changes against B; columns come from CASE_METRICS. */
import type { CaseThresholds, EvalResult } from "@/api/types";
import { NotRecorded, TraceLinkView } from "@/components/domain/RunMarks";
import { PassTag, Tag, VerdictTag } from "@/components/ui/Tag";
import type { ColumnNote } from "@/components/ui/Tip";
import { ColumnGuide, Th } from "@/components/ui/Tip";
import { gateWords } from "@/domain/gateWords";
import { caseName } from "@/domain/labels";
import type { Totals } from "@/domain/metrics/figures";
import { caseFigures, totals } from "@/domain/metrics/figures";
import { rowPick } from "@/lib/a11y";
import { cx } from "@/lib/format";
import { go } from "@/lib/routes";

import { thresholdsOf } from "../gates/gates";
import { CASE_METRICS } from "./caseColumns";
import { MetricChange } from "./Delta";
import { DeltaOnly } from "./deltaOptions";
import styles from "./ResultsTable.module.css";

function MetricCells({ now, before, gate }: { now: Totals; before?: Totals; gate?: CaseThresholds | null }) {
  return CASE_METRICS.map((m) => {
    const value = (m.gateValue ?? m.value)(now);
    const min = gate && m.gateMin ? m.gateMin(gate) : undefined;
    const low = min !== undefined && value !== null && value < min;
    const sub = m.sub?.(now);
    return (
      <td key={m.key} className={cx("num", m.strong && styles["strong"], low && "tone-bad", m.tone?.(now))}>
        {m.format(now) ?? <NotRecorded />}
        {sub && <div className="muted small">{sub}</div>}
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
  /** Where a case's document is shown with the run's boxes: its name links there, as does a row double-click. */
  caseLink?: (caseId: string) => string;
}) {
  const traces = run.cases.some((c) => c.trace?.url);
  const notes: ColumnNote[] = [
    { key: "case", label: "Case", tip: "A document in the dataset, with its hand-labelled ground truth." },
    {
      key: "gate",
      label: "Gate",
      tip: "The minimums this case must meet in this mode, and whether it did: “F1 ≥ 95%” is an F1 of at least 95%, “critical” critical-field accuracy, “silent” the most silent errors allowed. A figure that misses its minimum is shown in red.",
    },
    ...CASE_METRICS.map((m) => ({ key: `m-${m.key}`, label: m.label, tip: m.tip })),
    ...(traces
      ? [
          {
            key: "trace",
            label: "Trace",
            tip: "The run's trace in your tracing tool: every agent step, prompt and model call.",
          },
        ]
      : []),
  ];
  return (
    <ColumnGuide notes={notes}>
      <div className="table-scroll">
        <table className={cx("results", "table")}>
          <thead>
            <tr>
              <Th note="case">Case</Th>
              <Th note="gate">Gate</Th>
              {CASE_METRICS.map((m) => (
                <Th key={m.key} className={cx("num", m.thClass)} note={`m-${m.key}`}>
                  {m.label}
                </Th>
              ))}
              {traces && <Th note="trace">Trace</Th>}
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
                        // Short on screen; a screen reader reads it in full (the title is a mouse extra).
                        <div className={cx(styles["gate-rule"], "small muted")} title={words.full}>
                          <span aria-hidden="true">{words.short}</span>
                          <span className="sr-only">{words.full}</span>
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
    </ColumnGuide>
  );
}
