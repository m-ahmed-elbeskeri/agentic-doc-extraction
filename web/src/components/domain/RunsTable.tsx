import { useMemo, useState } from "react";

import type { RunSummary } from "@/api/types";
import { AriaDisabledButton } from "@/components/ui/AriaDisabledButton";
import { Empty, Skeleton } from "@/components/ui/Feedback";
import { VerdictTag } from "@/components/ui/Tag";
import type { ColumnNote } from "@/components/ui/Tip";
import { ColumnGuide, Th } from "@/components/ui/Tip";
import { runTitle, strategyLabel } from "@/domain/labels";
import type { RunSortKey } from "@/domain/metrics/runColumns";
import { RUN_METRICS, sortRuns } from "@/domain/metrics/runColumns";
import { useFolders } from "@/hooks/useFolders";
import { rowPick } from "@/lib/a11y";
import { cx, fmtDate } from "@/lib/format";
import { toggle } from "@/lib/lists";
import { go, href } from "@/lib/routes";

import { NotRecorded } from "./RunMarks";
import styles from "./RunsTable.module.css";

export function RunsTable({ runs, empty, compact }: { runs: RunSummary[] | null; empty: string; compact?: boolean }) {
  const folders = useFolders();
  const anyModel = (runs ?? []).some((r) => r.config?.model);
  const [picked, setPicked] = useState<string[]>([]);
  // When the filter hides a ticked run, its tick is removed for good, so it cannot reappear unseen
  // when the filter changes back. This is done during render ("adjusting state when a prop
  // changes", https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes), so no frame shows the stale tick.
  const ticked = runs ? picked.filter((n) => runs.some((r) => r.name === n)) : picked;
  if (ticked.length !== picked.length) setPicked(ticked);
  const [sort, setSort] = useState<{ key: RunSortKey; desc: boolean }>({ key: "created", desc: true });
  const sorted = useMemo(() => sortRuns(runs ?? [], sort.key, sort.desc), [runs, sort]);
  const columns = RUN_METRICS.filter((m) => !compact || !m.wide);
  const notes: ColumnNote[] = [
    {
      key: "created",
      label: "Run",
      tip: "The run's label, or its pipeline if it has none, and when it ran. “×3” means each document was run 3 times, to see how steady the results are. Click a row to open it; sort to order by date.",
    },
    {
      key: "pipeline",
      label: "Pipeline",
      tip: `The config profile the run used (a file in ${folders.configs_dir}/), and under it the vision model it called${anyModel ? "" : " (none: offline)"}.`,
    },
    ...columns.map((m) => ({ key: m.key, label: m.label, tip: m.tip })),
    {
      key: "gates",
      label: "Gates",
      tip: "Whether every case met its gate: minimum F1, minimum critical-field accuracy and a schema-valid output, set per case and mode in the dataset's suite file.",
    },
  ];
  const head = (key: RunSortKey, label: string, num = true) => (
    <Th
      key={key}
      className={cx(num && "num")}
      note={key}
      sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}
      onSort={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))}
    >
      {label}
    </Th>
  );
  const anyDataset = new Set((runs ?? []).map((r) => r.dataset_name ?? "")).size > 1;
  const sortName = sort.key === "created" ? "date" : RUN_METRICS.find((m) => m.key === sort.key)?.sortName;
  // At most two: ticking a third drops the first.
  const pick = (name: string) => setPicked(toggle(ticked, name).slice(-2));
  // The first run ticked is A, the one opened; the second is B, compared with it. Swap flips them.
  const [first, second] = ticked;
  if (runs === null) return <Skeleton />;
  if (!runs.length) return <Empty title="No evaluation runs">{empty}</Empty>;
  return (
    <>
      {!compact && (
        <div className={cx("table-tools", styles["compare-bar"], ticked.length > 0 && "is-active")}>
          <span className="muted small">
            {ticked.length === 0 &&
              `${sort.key === "created" ? (sort.desc ? "Newest first" : "Oldest first") : `By ${sortName}, ${sort.desc ? "highest first" : "lowest first"}`}. Tick two runs to compare.`}
            {first && !second && "1 run selected. Tick one more to compare."}
            {first && second && <CompareHint runs={runs} a={first} b={second} />}
          </span>
          {first && (
            <span className="row gap">
              {second ? (
                <>
                  <button type="button" onClick={() => setPicked([second, first])}>
                    Swap A and B
                  </button>
                  <a className="button primary-link" href={href.run(first, second)}>
                    Compare
                  </a>
                </>
              ) : (
                <AriaDisabledButton type="button" className="primary" inactive>
                  Compare
                </AriaDisabledButton>
              )}
              <button type="button" onClick={() => setPicked([])}>
                Clear
              </button>
            </span>
          )}
        </div>
      )}
      <ColumnGuide notes={notes}>
        <div className="table-scroll">
          <table className="table runs-table">
            <thead>
              <tr>
                {!compact && (
                  <th className={styles["pick"]}>
                    <span className="sr-only">Select</span>
                  </th>
                )}
                {head("created", "Run", false)}
                <Th note="pipeline">Pipeline</Th>
                {columns.map((m) => head(m.key, m.label))}
                <Th note="gates">Gates</Th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const open = () => go(href.run(r.name));
                return (
                  <tr
                    key={r.name}
                    className={cx("clickable", ticked.includes(r.name) && "is-selected")}
                    onClick={rowPick(open)}
                  >
                    {!compact && (
                      <td className={styles["pick"]} data-own-click>
                        <input
                          type="checkbox"
                          aria-label={`Select ${runTitle(r)} to compare`}
                          checked={ticked.includes(r.name)}
                          onChange={() => pick(r.name)}
                        />
                      </td>
                    )}
                    <td className={styles["run-cell"]}>
                      <a href={href.run(r.name)}>{runTitle(r)}</a>
                      <RepeatsMark times={r.repeats ?? 1} />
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
                        <div className="mono muted">
                          {r.config?.model ?? (r.strategy === "rules" ? "no model" : "—")}
                        </div>
                      )}
                    </td>
                    {columns.map((m) => {
                      const detail = m.detail?.(r);
                      const sub = m.sub?.(r);
                      return (
                        <td key={m.key} className={cx("num", m.tone?.(r))} title={detail?.join("\n")}>
                          {m.band && m.value(r) !== null && (
                            <span className={cx("band-dot", `band-${m.band(r) ?? "plain"}`)} aria-hidden="true" />
                          )}
                          {m.format(r) ?? <NotRecorded />}
                          {sub && <div className="muted small">{sub}</div>}
                          {/* The title is a mouse extra: the same lines are read out with the cell. */}
                          {detail && <span className="sr-only"> ({detail.join("; ")})</span>}
                        </td>
                      );
                    })}
                    <td>
                      <VerdictTag run={r} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </ColumnGuide>
    </>
  );
}

/** "×3" beside a run whose documents were each run several times; read out as "run 3 times". */
function RepeatsMark({ times }: { times: number }) {
  if (times <= 1) return null;
  return (
    <span className={cx("tag", styles["repeats"])} title={`Each document was run ${times} times`}>
      <span aria-hidden="true">×{times}</span>
      <span className="sr-only"> run {times} times</span>
    </span>
  );
}

/** What Compare will open: run `a` against `b`, by their titles. */
function CompareHint({ runs, a, b }: { runs: RunSummary[]; a: string; b: string }) {
  const name = (n: string) => runTitle(runs.find((r) => r.name === n) ?? { name: n });
  return (
    <>
      Open <b>{name(a)}</b> (A, ticked first) compared with <b>{name(b)}</b> (B).
    </>
  );
}
