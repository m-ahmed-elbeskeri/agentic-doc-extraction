/** The table of evaluation runs: sortable, two can be ticked to compare. The Runs page lists
 *  them all; Evaluate shows the latest few (`compact`). Its columns are RUN_METRICS. */
import { useMemo, useState } from "react";

import type { RunSummary } from "../api/types";
import { useFolders } from "../hooks/useFolders";
import { rowPick } from "../lib/a11y";
import { cx, fmtDate, runTitle } from "../lib/format";
import { strategyLabel } from "../lib/labels";
import { toggle } from "../lib/lists";
import type { RunSortKey } from "../lib/metrics/runColumns";
import { RUN_METRICS, sortRuns } from "../lib/metrics/runColumns";
import { go, href } from "../lib/routes";
import { Empty, Skeleton } from "./feedback";
import { NA } from "./RunMarks";
import styles from "./RunsTable.module.css";
import { SafeButton } from "./SafeButton";
import { VerdictTag } from "./Tag";
import { Th } from "./Tip";

export function RunsTable({ runs, empty, compact }: { runs: RunSummary[] | null; empty: string; compact?: boolean }) {
  const folders = useFolders();
  const anyModel = (runs ?? []).some((r) => r.config?.model);
  const [picked, setPicked] = useState<string[]>([]);
  // A tick only ever stays on a run the table shows: one the dataset filter hides (or that is gone
  // from the list) is cleared, never compared unseen. Adjusted while rendering, so no frame shows it.
  const visible = runs ? picked.filter((n) => runs.some((r) => r.name === n)) : picked;
  if (visible.length !== picked.length) setPicked(visible);
  const [sort, setSort] = useState<{ key: RunSortKey; desc: boolean }>({ key: "created", desc: true });
  const sorted = useMemo(() => sortRuns(runs ?? [], sort.key, sort.desc), [runs, sort]);
  const columns = RUN_METRICS.filter((m) => !compact || !m.wide);
  const head = (key: RunSortKey, label: string, tip: string, num = true) => (
    <Th
      key={key}
      className={cx(num && "num")}
      tip={tip}
      sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}
      onSort={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))}
    >
      {label}
    </Th>
  );
  // Show which dataset each run was scored on once runs come from more than one.
  const anyDataset = new Set((runs ?? []).map((r) => r.dataset_name ?? "")).size > 1;
  const sortName = sort.key === "created" ? "date" : RUN_METRICS.find((m) => m.key === sort.key)?.sortName;
  // At most two: ticking a third drops the first.
  const pick = (name: string) => setPicked((p) => toggle(p, name).slice(-2));
  // The first run ticked is B; the second, A, is the one opened and compared with it.
  const [first, second] = picked;
  if (runs === null) return <Skeleton />;
  if (!runs.length) return <Empty title="No evaluation runs">{empty}</Empty>;
  return (
    <>
      {!compact && (
        <div className={cx("table-tools", styles["compare-bar"], picked.length > 0 && "is-active")}>
          <span className="muted small">
            {picked.length === 0 &&
              `${sort.key === "created" ? (sort.desc ? "Newest first" : "Oldest first") : `By ${sortName}, ${sort.desc ? "highest first" : "lowest first"}`}. Tick two runs to compare.`}
            {first && !second && "1 run selected. Tick one more to compare."}
            {first && second && <CompareHint runs={runs} a={second} b={first} />}
          </span>
          {first && (
            <span className="row gap">
              {second ? (
                <a className="button primary-link" href={href.run(second, first)}>
                  Compare
                </a>
              ) : (
                <SafeButton type="button" className="primary" off>
                  Compare
                </SafeButton>
              )}
              <button type="button" onClick={() => setPicked([])}>
                Clear
              </button>
            </span>
          )}
        </div>
      )}
      <div className="table-scroll">
        <table className="table runs-table">
          <thead>
            <tr>
              {!compact && (
                <th className={styles["pick"]}>
                  <span className="sr-only">Select</span>
                </th>
              )}
              {head(
                "created",
                "Run",
                "The run's label, or its pipeline if it has none, and when it ran. Click a row to open it; sort to order by date.",
                false,
              )}
              <Th
                tip={`The config profile the run used (a file in ${folders.configs_dir}/), and under it the vision model it called${anyModel ? "" : " (none: offline)"}.`}
              >
                Pipeline
              </Th>
              {columns.map((m) => head(m.key, m.label, m.tip))}
              <Th tip="Whether every case met its gate: minimum F1, minimum critical-field accuracy and a schema-valid output, set per case and mode in the dataset's suite file.">
                Gates
              </Th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const open = () => go(href.run(r.name));
              return (
                <tr
                  key={r.name}
                  className={cx("clickable", picked.includes(r.name) && "is-selected")}
                  onClick={rowPick(open)}
                >
                  {!compact && (
                    <td className={styles["pick"]} data-own-click>
                      <input
                        type="checkbox"
                        aria-label={`Select ${runTitle(r)} to compare`}
                        checked={picked.includes(r.name)}
                        onChange={() => pick(r.name)}
                      />
                    </td>
                  )}
                  <td className={styles["run-cell"]}>
                    <a href={href.run(r.name)}>{runTitle(r)}</a>
                    <div className="muted small">
                      {anyDataset && r.dataset_name ? <>{r.dataset_name} · </> : null}
                      {fmtDate(r.created)}
                    </div>
                  </td>
                  <td
                    className={cx(styles["clip"], "small")}
                    title={[r.config?.name ?? strategyLabel(r.strategy), r.config?.model].filter(Boolean).join(", ")}
                  >
                    {r.config?.name ?? strategyLabel(r.strategy)}
                    {anyModel && (
                      <div className="mono muted">{r.config?.model ?? (r.strategy === "rules" ? "no model" : "—")}</div>
                    )}
                  </td>
                  {columns.map((m) => (
                    <td key={m.key} className={cx("num", m.tone?.(r))} title={m.title?.(r)}>
                      {m.band && m.value(r) !== null && (
                        <span className={cx("band-dot", `band-${m.band(r) ?? "plain"}`)} aria-hidden="true" />
                      )}
                      {m.format(r) ?? NA}
                    </td>
                  ))}
                  <td>
                    <VerdictTag run={r} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** What Compare will open: run `a` against `b`, by their titles. */
function CompareHint({ runs, a, b }: { runs: RunSummary[]; a: string; b: string }) {
  const name = (n: string) => runTitle(runs.find((r) => r.name === n) ?? { name: n });
  return (
    <>
      Compare <b>{name(a)}</b> against <b>{name(b)}</b> (the first one ticked).
    </>
  );
}
