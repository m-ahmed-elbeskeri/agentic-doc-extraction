/** "Runs of this document": a case the evaluation ran several times, its figures over those runs, and a
 *  link per run to what that run read. The report shows the worst run (the shown run) unless the URL's
 *  `?repeat=k` asks for another; only the shown run is marked right or wrong field by field. */
import { useId } from "react";

import type { EvalCase } from "@/api/types";
import { useHashParams } from "@/hooks/useAddress";
import { cx } from "@/lib/format";

import pageStyles from "./case.module.css";
import styles from "./CaseRepeats.module.css";
import { repeatHref, repeatRow, repeatsOf, spreadLines } from "./repeats";

export function CaseRepeats({
  run,
  evalCase,
  viewing,
}: {
  run: string; // the run page's run, for the links
  evalCase: EvalCase;
  viewing: number | null; // the run in view when not the shown one (repeats viewedRepeat)
}) {
  const heading = useId();
  const params = useHashParams();
  const repeats = repeatsOf(evalCase);
  if (!repeats) return null;
  const { n, summary } = repeats;
  const shown = evalCase.shown_repeat;
  // A case held to no gate this run (gate: null) never "passes", so its pass count says nothing.
  const gated = evalCase.gate !== null;
  const perRepeat = evalCase.per_repeat ?? [];
  return (
    <section className={styles["repeats"]} aria-labelledby={heading}>
      <h3 id={heading} className={pageStyles["sub-title"]}>
        Runs of this document
      </h3>
      <p className="small">
        This document was run {n} times. Each figure is the average over the runs, then the lowest and highest.
      </p>
      <dl className={cx(styles["spread"], "small")}>
        {spreadLines(summary).map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <ul className={cx(styles["counts"], "small")}>
        <li>
          Every critical field right in {summary.all_critical_right} of {n} runs.
        </li>
        {gated && (
          <li>
            Passed its gate in {summary.passed} of {n} runs.
          </li>
        )}
        <li>
          {summary.identical ? `All ${n} runs read the same values.` : "The runs did not all read the same values."}
        </li>
        {shown !== undefined &&
          (viewing === null ? (
            <li>
              Shown below: run {shown} of {n}, the worst. Pick a run in the table to see what it read.
            </li>
          ) : (
            <li>
              Shown below: run {viewing} of {n}. The report opens on run {shown}, the worst.
            </li>
          ))}
      </ul>
      {perRepeat.length > 0 && (
        <div className="table-scroll">
          <table className={cx(styles["repeat-table"], "table")}>
            <caption className="sr-only">Each run of this document</caption>
            <thead>
              <tr>
                <th scope="col">Run</th>
                <th scope="col">Passed</th>
                <th scope="col" className="num">
                  F1
                </th>
                <th scope="col" className="num">
                  Critical fields
                </th>
                <th scope="col" className="num">
                  Silent errors
                </th>
                <th scope="col" className="num">
                  Silent in critical
                </th>
                <th scope="col" className="num">
                  Cost
                </th>
                <th scope="col" className="num">
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {perRepeat.map((r) => {
                const row = repeatRow(r, gated);
                const isShown = r.repeat === shown;
                const inView = r.repeat === (viewing ?? shown);
                const marks = [isShown && "the worst", inView && "shown below"].filter(Boolean).join(", ");
                return (
                  <tr key={r.repeat} className={cx(inView && styles["is-shown"])}>
                    <th scope="row">
                      <a
                        href={repeatHref(run, params, isShown ? null : r.repeat)}
                        aria-current={inView ? "true" : undefined}
                      >
                        Run {r.repeat}
                      </a>
                      {marks && <span className={styles["shown-mark"]}> ({marks})</span>}
                    </th>
                    <td>{row.passed}</td>
                    <td className="num">{row.f1}</td>
                    <td className="num">{row.critical}</td>
                    <td className="num">{row.silent}</td>
                    <td className="num">{row.silentCritical}</td>
                    <td className="num">{row.cost}</td>
                    <td className="num">{row.time}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
