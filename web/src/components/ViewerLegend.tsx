/** What the colours of the boxes on a page mean: results against ground truth, or confidence. */
import { CONFIDENCE, cx } from "../lib/format";
import styles from "./ViewerLegend.module.css";

export function ViewerLegend({ truth }: { truth: boolean }) {
  return truth ? (
    <div className={cx(styles["viewer-legend"], "small muted")}>
      <span>
        <i className={cx(styles["sw"], styles["sw-ok"])} />
        correct
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-wrong"])} />
        wrong
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-missing"])} />
        missing
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-out"])} />
        not in output
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-ring"])} />
        selected
      </span>
    </div>
  ) : (
    <div className={cx(styles["viewer-legend"], "small muted")}>
      <span>Confidence:</span>
      <span>
        <i className={cx(styles["sw"], styles["sw-high"])} />
        {CONFIDENCE.high.toFixed(2)} and above
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-mid"])} />
        {CONFIDENCE.mid.toFixed(2)} to {CONFIDENCE.high.toFixed(2)}
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-low"])} />
        below {CONFIDENCE.mid.toFixed(2)}
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-out"])} />
        not in output
      </span>
      <span>
        <i className={cx(styles["sw"], styles["sw-missing"])} />
        nothing read
      </span>
    </div>
  );
}
