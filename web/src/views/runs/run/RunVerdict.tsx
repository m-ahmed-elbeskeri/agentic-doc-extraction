/** The opening of a run's Summary tab: each case against its gate (a failing case is a link to
 *  it), then one line on how the run was made. The Configuration tab has the rest. */
import type { EvalResult } from "../../../api/types";
import { plural } from "../../../lib/format";
import { caseName, strategyLabel } from "../../../lib/labels";
import { GateFigures } from "../gates/GateChecks";
import styles from "./RunVerdict.module.css";

export function RunVerdict({
  run,
  silent,
  created,
  onCase,
  onConfig,
}: {
  run: EvalResult;
  silent: number | null; // silent errors across all cases, when recorded
  created?: string;
  onCase: (id: string) => void; // open a failing case
  onConfig: () => void; // open the Configuration tab
}) {
  const cfg = run.config ?? {};
  const overrides = Object.keys(cfg.overrides ?? {}).length;
  const method = strategyLabel(cfg.strategy ?? run.strategy);
  const pipeline = cfg.name ?? method;
  const failing = run.cases.filter((c) => !c.passed);

  return (
    <div className="run-summary-head">
      <p className={styles["run-verdict"]}>
        {run.passed ? (
          <>
            {run.cases.map((c, i) => (
              <span key={c.id}>
                {i > 0 && "; "}
                {caseName(c.id)}: <GateFigures evalCase={c} />
              </span>
            ))}
            {(silent ?? 0) > 0 && `. ${plural(silent ?? 0, "silent error")}, listed first under Mistakes`}
          </>
        ) : (
          failing.map((c, i) => (
            <span key={c.id}>
              {i > 0 && "; "}
              <button type="button" className="link" onClick={() => onCase(c.id)}>
                {caseName(c.id)}
              </button>
              {": "}
              {c.gate === null ? "no gate, so not gated" : <GateFigures evalCase={c} miss={styles["verdict-miss"]} />}
            </span>
          ))
        )}
      </p>
      <div className="run-facts">
        <span>
          {pipeline}
          {pipeline.toLowerCase().includes(method.toLowerCase()) ? "" : ` (${method})`}
        </span>
        {cfg.model && (
          <span>
            Model <span className="mono">{cfg.model}</span>
            {cfg.effort ? `, effort ${cfg.effort}` : ""}
          </span>
        )}
        {cfg.provider === "handoff" && (
          <span title="Answers came through the hand-off provider, not an API call; cost is estimated from tokens">
            answers by hand-off
          </span>
        )}
        {created && <span>{created}</span>}
        {(cfg.file || overrides > 0) && (
          <button type="button" className="link" onClick={onConfig}>
            Config{cfg.file ? `: ${cfg.file}` : ""}
            {overrides ? ` + ${plural(overrides, "override")}` : ""}
          </button>
        )}
      </div>
    </div>
  );
}
