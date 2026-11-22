/** One evaluation run, as tabs: Summary, Case by case, Fields and Configuration. The URL holds
 *  the tab, case, view and field, so links, reloads, Back and Forward all land where they say;
 *  this page reads the tab and case from it (useHashParams) and changes them by writing it. */
import type { ReactNode } from "react";
import { useId, useState } from "react";

import { queries } from "@/api/queries";
import type { RunSummary } from "@/api/types";
import { useApi } from "@/api/useApi";
import { Alert } from "@/components/Alert";
import { Empty, PageLoading } from "@/components/feedback";
import { PageTitle } from "@/components/PageTitle";
import { Tabs } from "@/components/Tabs";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { cx, fmtDate, runTitle } from "@/lib/format";
import { F1_MEANS } from "@/lib/metrics/copy";
import { totals } from "@/lib/metrics/figures";
import { href } from "@/lib/routes";

import { CaseReport } from "../case/CaseReport";
import { CasePicker } from "./CasePicker";
import { CompareBar } from "./CompareBar";
import { ConfigPanel } from "./ConfigPanel";
import { ResultsTable } from "./ResultsTable";
import styles from "./RunDetail.module.css";
import { RunHeader } from "./RunHeader";
import { RunVerdict } from "./RunVerdict";
import { SummaryTiles } from "./SummaryTiles";
import type { RunTab } from "./tabs";
import { tabFrom } from "./tabs";

export function RunDetail({
  name,
  vs,
  runs,
  runsError = null,
}: {
  name: string;
  vs: string | null;
  runs: RunSummary[];
  runsError?: string | null; // why the list of runs (to compare with) could not be loaded
}) {
  const params = useHashParams();
  const tab = tabFrom(params);
  const caseId = params.get("case");
  const { data: run, error, reload } = useApi(queries.run(name));
  // The run compared with (B): a bad ?vs= says so in the compare bar rather than vanishing.
  const { data: compare, error: compareError } = useApi(vs ? queries.run(vs) : null);
  const ids = useId(); // the run's tabs and their panels
  // On the Fields tab a sidebar on the right holds the case list, and the case report draws its
  // views and sections into `navSlot` below it.
  const [navSlot, setNavSlot] = useState<HTMLDivElement | null>(null);

  const setTab = (next: RunTab) => {
    if (next === tab) return;
    // Written even for Summary: a view or field left in the URL would otherwise read as Fields.
    writeParams({ tab: next }, true); // Back returns to the previous tab
  };
  // One write: a new history entry only when it also changes the tab (from the header, say).
  const setCaseId = (id: string) => writeParams({ case: id, view: null, field: null, tab: "fields" }, tab !== "fields");
  /** A case's document, with the run's boxes on its pages (from the case-by-case table). */
  const caseOnPage = (id: string) => href.run(name, vs, { tab: "fields", case: id, view: "page" });
  /** From a summary tile to the Fields tab, on the view asked for: the case report opens on what
   *  the URL says. Back returns to the Summary. */
  const drill = (what: "flagged" | "mistakes") =>
    writeParams(
      {
        tab: "fields",
        view: what === "mistakes" ? "mistakes" : "all",
        review: what === "flagged" ? "1" : null,
        field: null,
      },
      true,
    );

  const back = (
    <a href={href.runs()} className="crumb">
      ← All runs
    </a>
  );
  if (!run)
    return <PageLoading crumb={back} title="Run" error={error} onRetry={reload} className={styles["run-view"]} />;
  const [first] = run.cases;
  if (!first)
    return (
      <div className={cx(styles["run-view"], "view")}>
        {back}
        <PageTitle>{runTitle(run)}</PageTitle>
        <Empty title="This run has no cases">It was started with a case filter that matched nothing.</Empty>
      </div>
    );

  const createdAt = runs.find((r) => r.name === name)?.created;
  const created = createdAt && fmtDate(createdAt);
  // The case shown: the one picked, else the first that failed its gate, else the first.
  const active = run.cases.find((one) => one.id === caseId) ?? run.cases.find((one) => !one.passed) ?? first;
  const silent = totals(run.cases).silent;
  const mistakes = run.cases.reduce((n, { metrics: m }) => n + m.wrong + m.missing + m.unexpected, 0);
  const tabs: { id: RunTab; label: string; count?: number }[] = [
    { id: "summary", label: "Summary" },
    { id: "metrics", label: run.cases.length > 1 ? "Case by case" : "Every metric" },
    { id: "fields", label: "Fields", count: mistakes || undefined },
    { id: "config", label: "Configuration" },
  ];
  const panel = (id: RunTab, body: ReactNode) =>
    tab === id && (
      <section
        className={styles["run-panel"]}
        role="tabpanel"
        id={`${ids}panel-${id}`}
        aria-labelledby={`${ids}tab-${id}`}
      >
        {body}
      </section>
    );

  return (
    <div className={cx(styles["run-view"], "view", tab === "fields" && "has-side")}>
      <div className={styles["run-main"]}>
        <RunHeader run={run} silent={silent} />
        {error && (
          <Alert onRetry={reload}>
            Could not load this run again: {error}. What is shown is the run as it was last loaded.
          </Alert>
        )}
        <CompareBar
          run={run}
          name={name}
          runs={runs}
          runsError={runsError}
          vs={vs}
          compare={compare}
          error={compareError}
          shownCase={tab === "fields" ? active.id : undefined}
        />

        <Tabs
          className={cx(styles["page-tabs"], "tabs")}
          label="Run"
          selected={tab}
          onSelect={setTab}
          items={tabs.map((item) => ({
            id: item.id,
            tabId: `${ids}tab-${item.id}`,
            controls: item.id === tab ? `${ids}panel-${item.id}` : undefined, // only the shown panel exists
            content: (
              <>
                {item.label}
                {item.count !== undefined && (
                  <span className="tab-count tone-bad">
                    <span className="sr-only">, </span>
                    {item.count}
                    <span className="sr-only"> {item.count === 1 ? "mistake" : "mistakes"}</span>
                  </span>
                )}
              </>
            ),
          }))}
        />

        {panel(
          "summary",
          <>
            <RunVerdict
              run={run}
              silent={silent}
              created={created}
              onCase={setCaseId}
              onConfig={() => setTab("config")}
            />
            <SummaryTiles run={run} compare={compare} onDrill={drill} />
          </>,
        )}
        {panel(
          "metrics",
          <>
            <p className={cx(styles["section-intro"], "muted small")}>
              {F1_MEANS} Critical covers the fields matching the dataset's critical-field patterns. Hover a heading for
              more.
            </p>
            <div className="card">
              <ResultsTable run={run} compare={compare} caseLink={caseOnPage} />
            </div>
          </>,
        )}
        {panel(
          "fields",
          // Drawn once the sidebar slot it draws its view tabs and outline into is there.
          navSlot && (
            <CaseReport
              key={`${name}:${active.id}`}
              run={name}
              evalCase={active}
              previous={compare?.cases.find((p) => p.id === active.id)}
              titles={compare ? { now: "This run (A)", before: `${runTitle(compare)} (B)` } : null}
              navSlot={navSlot}
            />
          ),
        )}
        {panel("config", <ConfigPanel run={run} name={name} created={created} />)}
      </div>
      {tab === "fields" && (
        <aside className={styles["run-side"]} aria-label="Cases and sections">
          <div className={styles["run-nav"]}>
            {run.cases.length > 1 && <CasePicker cases={run.cases} active={active} onPick={setCaseId} />}
            <div ref={setNavSlot} />
          </div>
        </aside>
      )}
    </div>
  );
}
