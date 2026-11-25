/** One run as tabs; the URL holds tab, case, view and field, so links, reloads and Back land where they say. */
import type { ReactNode } from "react";
import { useId, useState } from "react";

import { queries } from "@/api/queries";
import type { RunSummary } from "@/api/types";
import { useApi } from "@/api/useApi";
import { Alert } from "@/components/ui/Alert";
import { Crumb } from "@/components/ui/Crumb";
import { Empty, PageLoading } from "@/components/ui/Feedback";
import { PageTitle } from "@/components/ui/PageTitle";
import { Tabs } from "@/components/ui/Tabs";
import { runTitle } from "@/domain/labels";
import { F1_MEANS } from "@/domain/metrics/copy";
import { mistakesIn, totals } from "@/domain/metrics/figures";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { cx, fmtDate } from "@/lib/format";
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
  // The run compared with (B). A ?vs= naming no run is reported in the compare bar, not dropped.
  const { data: compare, error: compareError } = useApi(vs ? queries.run(vs) : null);
  const ids = useId(); // ties the run's tabs to their panels
  // On the Fields tab, the case report draws its view tabs and section outline into this sidebar slot.
  const [navSlot, setNavSlot] = useState<HTMLDivElement | null>(null);

  const setTab = (next: RunTab, via: "click" | "keys" = "click") => {
    if (next === tab) return;
    // Written even for Summary: a view or field left in the URL would otherwise read as Fields.
    // A click adds a history entry, so Back returns to the previous tab; arrowing along the tabs
    // replaces it, so Back does not step through every tab passed on the way.
    writeParams({ tab: next }, via === "click");
  };
  // One write; a new history entry only when the tab changes too.
  const setCaseId = (id: string) =>
    writeParams({ case: id, view: null, field: null, repeat: null, tab: "fields" }, tab !== "fields");
  const caseOnPage = (id: string) => href.run(name, vs, { tab: "fields", case: id, view: "page" });
  /** From a summary tile to the Fields tab on the view asked for; Back returns to the Summary. */
  const drill = (what: "flagged" | "mistakes") =>
    writeParams(
      {
        tab: "fields",
        view: what === "mistakes" ? "mistakes" : "all",
        review: what === "flagged" ? "1" : null,
        field: null,
        repeat: null, // the shown run: the tables score it alone
      },
      true,
    );

  const back = <Crumb href={href.runs()}>All runs</Crumb>;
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
  const active = run.cases.find((one) => one.id === caseId) ?? run.cases.find((one) => !one.passed) ?? first;
  const silent = totals(run.cases).silent;
  const mistakes = mistakesIn(run.cases);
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
      {/* Before the main column in the page, though drawn to its right: its view tabs switch the case
          below, so Tab from them must reach it (focus order follows the page, not the layout). */}
      {tab === "fields" && (
        <aside className={styles["run-side"]} aria-label="Cases and sections">
          <div className={styles["run-nav"]}>
            {run.cases.length > 1 && <CasePicker cases={run.cases} active={active} onPick={setCaseId} />}
            <div ref={setNavSlot} />
          </div>
        </aside>
      )}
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
              {F1_MEANS} Critical covers the fields matching the dataset's critical-field patterns. Open "What the
              columns mean" for more.
            </p>
            <div className="card">
              <ResultsTable run={run} compare={compare} caseLink={caseOnPage} />
            </div>
          </>,
        )}
        {panel(
          "fields",
          // Waits for the sidebar slot it draws into.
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
    </div>
  );
}
