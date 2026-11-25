import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Field, Meta } from "@/api/types";
import { JobProblem } from "@/components/domain/JobProblem";
import { Empty, Skeleton } from "@/components/ui/Feedback";
import { LiveNote } from "@/components/ui/LiveNote";
import { PageHead } from "@/components/ui/PageHead";
import { withGaps } from "@/domain/fields";
import { profileOf } from "@/domain/metaLookups";
import { usePageKeys } from "@/hooks/useKeys";
import { cx, plural, secs } from "@/lib/format";
import { usePlaygroundStore } from "@/session/playgroundStore";

import { contextOf, INITIAL_VIEW, locate, openOn, turnTo } from "./panelState";
import { PipelineDiagram } from "./pipeline/PipelineDiagram";
import type { AgentId } from "./pipeline/pipelineGraph";
import styles from "./playground.module.css";
import { ResultPanels } from "./ResultPanels";
import { Setup } from "./Setup";
import { Summary } from "./Summary";
import { useExtraction } from "./useExtraction";
import { useResultAddress } from "./useResultAddress";

export function PlaygroundPage({ meta }: { meta: Meta }) {
  const store = usePlaygroundStore();
  const [view, setView] = useState(INITIAL_VIEW);
  const [agent, setAgent] = useState<AgentId | null>(null);
  const split = useRef<HTMLElement>(null);
  const extraction = useExtraction(meta);
  // The result shown is the task's own, or a job a link names (resultAddress has the rules).
  const shown = useResultAddress(extraction);
  const result = shown.kind === "problem" ? null : shown.result;
  // The task's run is what the page shows only while the result shown is the task's.
  const running = shown.kind === "thisTabsRun" && extraction.task.running;

  // A result that has not been opened yet opens on its first page. A new result has to reset panel
  // and agent choices the user made, which no value derived from props can do, so the reset happens
  // during render (adjusting state when a prop changes; see RunsTable).
  const [openedFor, setOpenedFor] = useState(() => store.openedRun());
  if (result && result.run_id !== openedFor) {
    setOpenedFor(result.run_id);
    setView((v) => openOn(v, result));
    setAgent(null);
  }
  useEffect(() => {
    if (result) store.markOpened(result.run_id);
  }, [store, result]);

  const extract = () => {
    setView((v) => ({ ...v, selected: null }));
    setAgent(null);
    extraction.run();
  };

  // Unread answer areas worth showing: ones ground truth expects, or ones a check flagged.
  const fieldsWithGaps: Field[] = useMemo(
    () => (result ? withGaps(result.report, result.golden?.fields) : []),
    [result],
  );
  const ctx = useMemo(() => contextOf(result), [result]);
  // Scrolls at once: some embedded and background tabs skip smooth scrolling altogether.
  const reveal = () => split.current?.scrollIntoView({ behavior: "auto", block: "start" });

  const select = (path: string | null, opts: { keepTab?: boolean; reveal?: boolean } = {}) => {
    setView((v) => locate(v, fieldsWithGaps, path, opts.keepTab));
    if (path && opts.reveal) reveal();
  };
  const setPage = (page: number) => setView((v) => turnTo(v, page));
  const { page } = view;
  const planOf = (file: string | null | undefined) => profileOf(meta, file)?.plan;

  // Left and right arrows turn pages anywhere in the result (tabs and radios keep their own).
  const pageKeys = usePageKeys(page, result?.pages.length ?? 0, setPage);
  const splitRef = useCallback(
    (el: HTMLElement | null) => {
      split.current = el;
      return pageKeys(el);
    },
    [pageKeys],
  );

  const showPrevious = result !== null && running;

  return (
    <div className="view">
      <PageHead title="Playground" intro="Extract one PDF with a pipeline and check what it read." />

      <Setup meta={meta} extraction={extraction} onRun={extract} />
      {/* The task's own outcome; a linked job's ending is said below in its own words. */}
      {shown.kind === "thisTabsRun" && (
        <JobProblem error={extraction.task.error} lost={extraction.task.lost} onCancelLost={extraction.cancelLost} />
      )}
      <LiveNote show={shown.kind === "problem"}>{shown.kind === "problem" && shown.text}</LiveNote>
      <LiveNote show={shown.kind === "thisTabsRun" && extraction.task.cancelled}>
        Cancelled: the extraction stopped before it finished.
      </LiveNote>
      <LiveNote show={shown.kind === "linked" && shown.waiting}>
        Job <span className="mono">{shown.kind === "linked" && shown.job}</span> is still running on the server. It will
        be followed here when the current extraction ends.
      </LiveNote>
      {shown.kind === "linked" && !shown.result && !shown.waiting && (
        <section className="card" aria-busy="true">
          <p className="small muted">
            Reading job <span className="mono">{shown.job}</span> from the server.
          </p>
          <Skeleton rows={3} />
        </section>
      )}

      {result && !running && (
        <Summary
          result={result}
          ctx={ctx}
          onLocate={(p) => select(p, { reveal: true })}
          onChecks={() => {
            setView((v) => ({ ...v, tab: "issues" }));
            reveal();
          }}
        />
      )}

      {!result && !running && shown.kind === "thisTabsRun" && (
        <Empty title="No extraction yet">Choose a document and a pipeline, then press Extract.</Empty>
      )}

      {/* The last result stays, dimmed and labelled, while a new one runs, so it is not read as new. */}
      <LiveNote show={showPrevious} tone="plain" className={cx(styles["previous-note"], "small")}>
        Below is the previous result, for <span className="mono">{result?.filename}</span>, until this extraction
        finishes.
      </LiveNote>
      {result && (
        <ResultPanels
          result={result}
          previous={running}
          view={view}
          setView={setView}
          fields={fieldsWithGaps}
          ctx={ctx}
          onSelect={select}
          sectionRef={splitRef}
        />
      )}

      <section className="card">
        <div className="card-head">
          <h2>Agent pipeline</h2>
          {result && (
            <span className="muted small">
              {plural(Object.keys(result.report.timings_s).length, "agent")},{" "}
              {plural(result.report.agent_trace.length, "message")}, {secs(result.report.metrics.latency.total_s)}
            </span>
          )}
        </div>
        <PipelineDiagram
          strategy={result && !running ? result.report.strategy : extraction.strategy}
          plan={planOf(result && !running ? result.config.file : extraction.runningProfile)}
          trace={running ? undefined : result?.report.agent_trace}
          timings={running ? undefined : result?.report.timings_s}
          running={running}
          runKey={result?.run_id}
          selected={agent}
          onSelect={setAgent}
        />
      </section>
    </div>
  );
}
