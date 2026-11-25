/** Pick a run to compare with (B), swap the two, and see how their settings differ. */
import { Fragment } from "react";

import type { EvalResult, RunSummary } from "@/api/types";
import { runStrategyLabel, runTitle, strategyLabel } from "@/domain/labels";
import { verdictOf } from "@/domain/verdict";
import { useHashParams } from "@/hooks/useAddress";
import { cx, fmtDate } from "@/lib/format";
import { go, href } from "@/lib/routes";

import { configDiff } from "./compare";
import styles from "./CompareBar.module.css";

export function CompareBar({
  run,
  name,
  runs,
  runsError = null,
  vs,
  compare,
  error = null,
  shownCase,
}: {
  run: EvalResult;
  name: string;
  runs: RunSummary[];
  runsError?: string | null; // why the runs to choose from could not be loaded
  vs: string | null;
  compare: EvalResult | null;
  error?: string | null; // why the run named by `vs` could not be loaded
  shownCase?: string; // the case report's case, when one is shown: kept across a swap of A and B
}) {
  // A comparison change keeps everything in the URL but `vs`, read live so links follow the case report.
  const params = useHashParams();
  const to = (a: string, b: string | null) =>
    href.run(a, b, {
      ...Object.fromEntries([...params].filter(([key]) => key !== "vs")),
      case: params.get("case") ?? shownCase,
    });
  const choose = (other: string) => go(to(name, other || null));
  const method = runStrategyLabel(run);

  return (
    <>
      <div className={cx(styles["compare-bar-run"], "small", compare && "is-on")}>
        <label className={styles["compare-control"]}>
          <span className="muted">Compare with</span>
          <select value={vs ?? ""} onChange={(e) => choose(e.target.value)}>
            <option value="">no other run</option>
            {/* A run compared with that the list lacks (older, or a typed address) is still the choice. */}
            {vs && !runs.some((r) => r.name === vs) && <option value={vs}>{compare ? runTitle(compare) : vs}</option>}
            {(["Runs", "Baselines"] as const).map((group) => {
              const items = runs.filter((r) => r.name !== name && (group === "Baselines") === r.baseline);
              return items.length ? (
                <optgroup key={group} label={group}>
                  {items.map((r) => (
                    <option key={r.name} value={r.name}>
                      {runTitle(r)} · {strategyLabel(r.strategy).toLowerCase()} · {fmtDate(r.created, "short")} ·{" "}
                      {verdictOf(r)}
                    </option>
                  ))}
                </optgroup>
              ) : null;
            })}
          </select>
        </label>
        {runsError && (
          <span className="tone-bad" role="status">
            Could not load the runs to compare with: {runsError}
          </span>
        )}
        {compare && (
          <span className={styles["compare-actions"]}>
            <a className="button small" href={to(compare.name, name)}>
              Swap A and B
            </a>
            <a className="button small" href={to(name, null)}>
              Stop comparing
            </a>
          </span>
        )}
        {/* A compared run that cannot be loaded (renamed, deleted, a hand-edited address). */}
        {vs && error && (
          <span className={styles["compare-actions"]}>
            <span className={cx(styles["compare-error"], "tone-bad")} role="alert">
              Cannot compare with {vs}: {error}
            </span>
            <a className="button small" href={to(name, null)}>
              Stop comparing
            </a>
          </span>
        )}
      </div>
      {compare && (
        <div className={cx(styles["compare-info"], "small")}>
          <dl className={styles["compare-list"]}>
            <dt>A</dt>
            <dd>This run</dd>
            <dt>B</dt>
            <dd>
              {runTitle(compare)}{" "}
              <span className="muted">
                ({verdictOf(compare) === "not gated" ? "not gated" : `${verdictOf(compare)} its gates`})
              </span>
            </dd>
            {configDiff(run, compare).map(([setting, here, there]) => (
              <Fragment key={setting}>
                <dt className="muted">{setting}</dt>
                <dd>
                  <span className="mono">{here}</span> <span className="muted">in A,</span>{" "}
                  <span className="mono">{there}</span> <span className="muted">in B</span>
                </dd>
              </Fragment>
            ))}
          </dl>
          {compare.strategy !== run.strategy && (
            <p className="muted">
              Judged against different gates ({method.toLowerCase()} and {strategyLabel(compare.strategy).toLowerCase()}
              ): compare the figures, not the pass/fail badges.
            </p>
          )}
        </div>
      )}
    </>
  );
}
