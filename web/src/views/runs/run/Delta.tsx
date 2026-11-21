/** Delta widgets: how a figure changed against the compared run (B), as a signed difference, a
 *  cost ratio or a time ratio. (ChangedTable is the case report's list of fields that changed.) */
import { createContext, useContext } from "react";

import { cx, secs, usd } from "../../../lib/format";
import type { Totals } from "../../../lib/metrics/figures";
import type { Metric } from "../../../lib/metrics/metric";
import type { CaseMetric } from "./caseColumns";
import styles from "./Delta.module.css";

/** Which way is better, as the metric columns define it. */
type Dir = Metric<unknown>["better"];

/** What the compared run is called next to its values. */
const B = "B";

/** Settings for a change in a rate, shown in percentage points ("+1.5 pts"). */
export const POINTS = { unit: " pts", better: "up" as Dir, scale: 100 };

// In the case-by-case table each cell shows only the change; B's figure is in its tooltip.
export const DeltaOnly = createContext(false);

/** Change against the compared run: green when better, red when worse, muted when equal. */
export function Change({
  now,
  before,
  unit,
  better,
  scale = 1,
  digits = 1,
  noise = 0,
  show,
}: {
  now: number | null | undefined;
  before: number | null | undefined;
  unit: string;
  better: Dir;
  scale?: number;
  digits?: number;
  noise?: number;
  show?: string; // the compared run's value, as displayed
}) {
  const only = useContext(DeltaOnly);
  if (now === null || now === undefined || before === null || before === undefined) return null;
  // Differences of the values as displayed, so "87.0% was 86.0%" reads +1.0, not +0.9.
  const round = (x: number) => Math.round(x * scale * 10 ** digits) / 10 ** digits;
  const d = round(now) - round(before);
  if (Math.abs(d) < 1e-9)
    return only ? null : (
      <span className={styles["delta-line"]}>
        <span className={styles["was"]}>same as {B}</span>
      </span>
    );
  // Changes inside the noise band (e.g. timing jitter) are shown but not coloured.
  const tone = Math.abs(d) <= noise ? "same" : (better === "up" ? d > 0 : d < 0) ? "up" : "down";
  return (
    <span className={styles["delta-line"]}>
      {show && !only && (
        <span className={styles["was"]}>
          vs {B} {show}
        </span>
      )}
      <span className={cx(styles["delta"], tone)} title={show ? `This run minus ${B} (${show})` : undefined}>
        {only ? "" : "("}
        {d > 0 ? "+" : "−"}
        {Math.abs(d).toFixed(digits)}
        {unit}
        {only ? "" : ")"}
      </span>
    </span>
  );
}

/** B's cost and the ratio to it: "B ≈$0.0161, 16x cheaper". */
export function CostChange({
  now,
  before,
  estimated,
}: {
  now: number | null;
  before: number | null;
  estimated: boolean;
}) {
  if (now === null || before === null) return null;
  const prefix = estimated && before ? "≈" : "";
  if (!now || !before || Math.abs(now / before - 1) < 0.1)
    return (
      <span className={styles["delta-line"]}>
        <span className={styles["was"]}>
          vs {B} {prefix}
          {usd(before)}
        </span>
      </span>
    );
  const cheaper = now < before;
  const factor = cheaper ? before / now : now / before;
  return (
    <span className={styles["delta-line"]}>
      <span className={styles["was"]}>
        vs {B} {prefix}
        {usd(before)}
      </span>
      <span className={cx(styles["delta"], cheaper ? "up" : "down")}>
        ({factor.toFixed(factor >= 10 ? 0 : 1)}x {cheaper ? "cheaper" : "dearer"})
      </span>
    </span>
  );
}

/** "was 4.6s, 55x slower": ratios read better than percentages for big timing swings. */
export function TimeChange({ now, before }: { now: number; before?: number }) {
  if (before === undefined || before <= 0 || now <= 0) return null;
  const ratio = now / before;
  if (Math.abs(ratio - 1) < 0.1 || Math.abs(now - before) < 0.05)
    // timing jitter
    return (
      <span className={styles["delta-line"]}>
        <span className={styles["was"]}>
          vs {B} {secs(before)}
        </span>
      </span>
    );
  const slower = ratio > 1;
  const factor = slower ? ratio : 1 / ratio;
  const text =
    factor >= 1.5
      ? `${factor.toFixed(factor >= 10 ? 0 : 1)}x ${slower ? "slower" : "faster"}`
      : `${slower ? "+" : "−"}${Math.abs((ratio - 1) * 100).toFixed(0)}%`;
  return (
    <span className={styles["delta-line"]}>
      <span className={styles["was"]}>
        vs {B} {secs(before)}
      </span>
      <span className={cx(styles["delta"], slower ? "down" : "up", factor >= 2 && styles["big"])}>({text})</span>
    </span>
  );
}

/** A metric's change against B, the way its column shows changes (points, a count or a ratio). */
export function MetricChange({ m, now, before }: { m: CaseMetric; now: Totals; before?: Totals }) {
  if (!m.change) return null;
  const was = before ? m.value(before) : null;
  if (m.change === "time") return <TimeChange now={m.value(now) ?? 0} before={was ?? undefined} />;
  return (
    <Change
      now={m.value(now)}
      before={was}
      better={m.better}
      unit={m.change === "points" ? POINTS.unit : ""}
      scale={m.change === "points" ? POINTS.scale : 1}
      digits={m.digits ?? (m.change === "points" ? 1 : 0)}
      noise={m.noise}
      show={before ? (m.format(before) ?? undefined) : undefined}
    />
  );
}
