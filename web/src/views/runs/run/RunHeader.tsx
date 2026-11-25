/** The top of a run page on every tab: back link, title and gate verdict (RunVerdict explains it). */
import type { EvalResult } from "@/api/types";
import { Crumb } from "@/components/ui/Crumb";
import { PageTitle } from "@/components/ui/PageTitle";
import { Tag } from "@/components/ui/Tag";
import { runStrategyLabel, runTitle, strategyLabel } from "@/domain/labels";
import { verdictOf, verdictTone } from "@/domain/verdict";
import { plural } from "@/lib/format";
import { href } from "@/lib/routes";

import styles from "./RunHeader.module.css";

export function RunHeader({ run, silent }: { run: EvalResult; silent: number | null }) {
  const cfg = run.config ?? {};
  // Whose thresholds the run was held to: its own gate when it records one, else its strategy's.
  const gate = cfg.gate ? strategyLabel(cfg.gate) : runStrategyLabel(run);
  const withSilent = (silent ?? 0) > 0 ? `, with ${plural(silent ?? 0, "silent error")}` : "";
  const verdict = verdictOf(run);
  const ungated = run.cases.filter((c) => c.gate === null).length;
  return (
    <header className={styles["run-header"]}>
      <div className={styles["run-header-main"]}>
        <Crumb href={href.runs()}>All runs</Crumb>
        <div className="page-head-row">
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
