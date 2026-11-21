/** A run's cases as a vertical list of tabs in the run page's right sidebar (on the Fields tab). */
import { useId } from "react";

import type { EvalCase } from "../../../api/types";
import { Tabs } from "../../../components/Tabs";
import { cx, pct } from "../../../lib/format";
import { caseName } from "../../../lib/labels";
import styles from "../runs.module.css";

export function CasePicker({
  cases,
  active,
  onPick,
}: {
  cases: EvalCase[];
  active: EvalCase;
  onPick: (id: string) => void;
}) {
  const heading = useId();
  // What a screen reader hears beyond what is shown: the figure's name, and a failed gate.
  // A case with no gate (gate: null) does not pass, but it does not fail one either.
  const fails = (c: EvalCase) =>
    !c.passed && <span className="sr-only">{c.gate === null ? ", no gate" : ", fails its gate"}</span>;
  // The selected tab controls the case report shown (its section is `case-<id>`).
  const controls = (c: EvalCase) => (c.id === active.id ? `case-${c.id}` : undefined);
  return (
    <div className={styles["side-group"]}>
      <div className={styles["side-label"]} id={heading}>
        Case
      </div>
      <Tabs
        className={styles["side-list"]}
        itemClass="side-link"
        labelledBy={heading}
        vertical
        selected={active.id}
        onSelect={onPick}
        items={cases.map((c) => ({
          id: c.id,
          controls: controls(c),
          content: (
            <>
              <span className={styles["side-text"]}>{caseName(c.id)}</span>
              <span className={cx(styles["side-count"], !c.passed && "tone-bad")}>
                <span className="sr-only">, F1 </span>
                {pct(c.metrics.f1)}
              </span>
              {fails(c)}
            </>
          ),
        }))}
      />
    </div>
  );
}
