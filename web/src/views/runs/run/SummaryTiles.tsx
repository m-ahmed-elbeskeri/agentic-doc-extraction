/** The Summary tab: six tiles (the gate figures, silent errors, review load, time, cost), each
 *  with its change against B when comparing. Silent errors and review load open the Fields tab. */
import type { EvalCase, EvalResult } from "../../../api/types";
import { MetricStrip } from "../../../components/MetricStrip";
import { cx, pct, plural, secs, usd } from "../../../lib/format";
import { caseName } from "../../../lib/labels";
import { TIPS } from "../../../lib/metrics/copy";
import { totals, worstCases } from "../../../lib/metrics/figures";
import type { GateCheck } from "../gates/gates";
import { gateChecks, thresholdsOf } from "../gates/gates";
import { costPer1000 } from "./caseColumns";
import { Change, CostChange, POINTS, TimeChange } from "./Delta";
import styles from "./SummaryTiles.module.css";

/** Whether the case misses its recorded limit for this figure (not gated, or none recorded: no). */
const fails = (evalCase: EvalCase, figure: GateCheck["name"]) =>
  gateChecks(evalCase).some((check) => check.name === figure && !check.ok);

/** The limit under a tile: the case's recorded one, or that it was not gated; nothing for an older
 *  run that did not record its limits. */
const limitOf = (evalCase: EvalCase, pick: (t: NonNullable<ReturnType<typeof thresholdsOf>>) => number) => {
  if (evalCase.gate === null) return "not gated";
  const t = thresholdsOf(evalCase);
  return t ? `gate ${pct(pick(t), 0)}` : "";
};

export function SummaryTiles({
  run,
  compare,
  onDrill,
}: {
  run: EvalResult;
  compare: EvalResult | null;
  onDrill: (what: "flagged" | "mistakes") => void;
}) {
  const totalsA = totals(run.cases);
  // The gates judge each case, so the tiles show the case where each figure is lowest.
  const worstOf = worstCases(run.cases, totalsA);
  if (!worstOf) return null; // a run with no cases has no figures (RunDetail says so instead)
  const { f1: worst, critical: worstCrit } = worstOf;
  const several = run.cases.length > 1;
  const totalsB = compare ? totals(compare.cases) : null;
  const inB = (evalCase: EvalCase) => compare?.cases.find((other) => other.id === evalCase.id);
  const worstInB = inB(worst);
  const worstCritInB = inB(worstCrit);
  const where = (gate: string, c: EvalCase) => [gate, several ? caseName(c.id) : ""].filter(Boolean).join(" · ");
  const openLink = (text: string, title: string, what: "flagged" | "mistakes") => (
    <button type="button" className={styles["metric-link"]} title={title} onClick={() => onDrill(what)}>
      {text}
      <span className={styles["metric-go"]} aria-hidden="true">
        ›
      </span>
    </button>
  );

  return (
    <div className={cx("run-summary", "card")}>
      <MetricStrip
        items={[
          {
            label: several ? "Worst-case F1" : "F1",
            value: pct(worst.metrics.f1),
            tone: fails(worst, "F1") ? "bad" : undefined,
            title: `Lowest F1 of any case (${caseName(worst.id)}); the gate applies per case. Mean across cases: ${totalsA.f1 === null ? "—" : pct(totalsA.f1)}`,
            sub: (
              <>
                {where(
                  limitOf(worst, (t) => t.min_f1),
                  worst,
                )}
                <Change
                  now={worst.metrics.f1}
                  before={worstInB?.metrics.f1}
                  show={worstInB ? pct(worstInB.metrics.f1) : undefined}
                  {...POINTS}
                />
              </>
            ),
          },
          {
            label: several ? "Worst-case critical fields" : "Critical fields",
            value: pct(worstCrit.metrics.critical_accuracy),
            tone: fails(worstCrit, "critical fields") ? "bad" : undefined,
            title: `${TIPS.critical} This is the case where it is lowest; the gate checks it per case.`,
            sub: (
              <>
                {where(
                  limitOf(worstCrit, (t) => t.min_critical_accuracy),
                  worstCrit,
                )}
                <Change
                  now={worstCrit.metrics.critical_accuracy}
                  before={worstCritInB?.metrics.critical_accuracy}
                  show={worstCritInB ? pct(worstCritInB.metrics.critical_accuracy) : undefined}
                  {...POINTS}
                />
              </>
            ),
          },
          {
            label: several ? "Silent errors, all cases" : "Silent errors",
            tone: totalsA.silent ? "bad" : totalsA.silent === 0 ? "good" : undefined,
            value: totalsA.silent
              ? openLink(String(totalsA.silent), "Show the mistakes, silent errors first", "mistakes")
              : (totalsA.silent ?? "—"),
            title: TIPS.silent,
            sub: (
              <>
                {/* null: the run predates review metrics, which is not the same as no mistakes */}
                {totalsA.errors === null
                  ? "not recorded"
                  : totalsA.errors
                    ? `${totalsA.flagged} of ${plural(totalsA.errors, "mistake")} flagged`
                    : "no mistakes"}
                <Change
                  now={totalsA.silent}
                  before={totalsB?.silent}
                  unit=""
                  better="down"
                  digits={0}
                  show={totalsB?.silent != null ? String(totalsB.silent) : undefined}
                />
              </>
            ),
          },
          {
            label: several ? "Fields not flagged, mean" : "Fields not flagged",
            value:
              totalsA.review === null
                ? "—"
                : openLink(pct(totalsA.review, 0), "Show the fields sent for review", "flagged"),
            title: several ? `${TIPS.notFlagged} Averaged over cases.` : TIPS.notFlagged,
            sub: (
              <Change
                now={totalsA.review}
                before={totalsB?.review}
                {...POINTS}
                digits={0}
                show={totalsB?.review != null ? pct(totalsB.review, 0) : undefined}
              />
            ),
          },
          {
            label: "Time",
            title: TIPS.time,
            value: secs(totalsA.elapsed),
            sub: <TimeChange now={totalsA.elapsed ?? 0} before={totalsB?.elapsed ?? undefined} />,
          },
          {
            label: "Model cost",
            value: `${totalsA.estimated && totalsA.usd ? "≈" : ""}${usd(totalsA.usd)}`,
            title: totalsA.estimated ? `${TIPS.cost} ${TIPS.estimated}` : TIPS.cost,
            sub: (
              <>
                {totalsA.usd !== null &&
                  `${costPer1000(totalsA)} per 1,000 docs${totalsA.estimated ? ", estimated" : ""}`}
                {totalsB && <CostChange now={totalsA.usd} before={totalsB.usd} estimated={totalsB.estimated} />}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
