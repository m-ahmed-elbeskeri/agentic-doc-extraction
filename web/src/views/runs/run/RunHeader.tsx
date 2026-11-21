/** The top of a run page, the same on every tab: the way back, the run's title and whether it
 *  passes its gates. Why, and how it was run, open the Summary tab (RunVerdict). */
import type { EvalResult } from "../../../api/types";
import { PageTitle } from "../../../components/PageTitle";
import { Tag, verdictOf, verdictTone } from "../../../components/Tag";
import { plural, runTitle } from "../../../lib/format";
import { strategyLabel } from "../../../lib/labels";
import { href } from "../../../lib/routes";
import styles from "./RunHeader.module.css";

export function RunHeader({ run, silent }: { run: EvalResult; silent: number | null }) {
  const cfg = run.config ?? {};
  // Whose thresholds the run was held to: its own gate when it records one, else its strategy's.
  const gate = cfg.gate ? strategyLabel(cfg.gate) : strategyLabel(cfg.strategy ?? run.strategy);
  const withSilent = (silent ?? 0) > 0 ? `, with ${plural(silent ?? 0, "silent error")}` : "";
  const verdict = verdictOf(run);
  const ungated = run.cases.filter((c) => c.gate === null).length;
  return (
    <header className={styles["run-header"]}>
      <div className={styles["run-header-main"]}>
        <a href={href.runs()} className="crumb">
          ← All runs
        </a>
        <div className="run-head">
          <PageTitle>{runTitle(run)}</PageTitle>
          {verdict === "not gated" ? (
            <Tag tone={verdictTone(verdict)}>
              Not gated: {plural(ungated, "case")} with no {gate.toLowerCase()} gate
            </Tag>
          ) : (
            <Tag tone={!run.passed ? "bad" : withSilent ? "warn" : "good"}>
              {run.passed ? "Passes" : "Fails"} its {gate.toLowerCase()} gates{withSilent}
            </Tag>
          )}
        </div>
      </div>
    </header>
  );
}
