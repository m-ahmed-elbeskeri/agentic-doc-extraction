/** A run's cases as a vertical list of tabs in the run page's right sidebar (on the Fields tab). */
import { useId } from "react";

import type { EvalCase } from "@/api/types";
import { Tabs } from "@/components/ui/Tabs";
import { caseName } from "@/domain/labels";
import { cx, pct } from "@/lib/format";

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
  // Screen-reader extras: the figure's name and a failed gate (gate: null neither passes nor fails).
  const fails = (c: EvalCase) =>
    !c.passed && <span className="sr-only">{c.gate === null ? ", no gate" : ", fails its gate"}</span>;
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
        onSelect={(id) => onPick(id)}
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
