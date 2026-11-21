/** The Playground: extract one PDF with a pipeline and see what each agent read, where, and why. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Field, Meta } from "../../api/types";
import { Empty } from "../../components/feedback";
import { JobProblem } from "../../components/JobProblem";
import { PageHead } from "../../components/PageHead";
import { usePageKeys } from "../../hooks/useKeys";
import { withGaps } from "../../lib/fields";
import { cx, plural, secs } from "../../lib/format";
import { profileOf } from "../../lib/lookups";
import { usePlaygroundStore } from "../../session/playgroundStore";
import { contextOf, INITIAL_VIEW, locate, openOn } from "./panelState";
import { PipelineDiagram } from "./pipeline/PipelineDiagram";
import type { AgentId } from "./pipeline/pipelineGraph";
import styles from "./playground.module.css";
import { ResultPanels } from "./ResultPanels";
import { Setup } from "./Setup";
import { Summary } from "./Summary";
import { useExtraction } from "./useExtraction";
import { useResultAddress } from "./useResultAddress";

export function Playground({ meta }: { meta: Meta }) {
  const store = usePlaygroundStore();
  const [view, setView] = useState(INITIAL_VIEW);
  const [agent, setAgent] = useState<AgentId | null>(null);
  const split = useRef<HTMLElement>(null);
  const extraction = useExtraction(meta);
  const { goneJob } = useResultAddress(extraction);
  const { result } = extraction.task;

  // A result the panels have not opened on yet (just extracted, perhaps while this page was
  // away) opens on its first page to review; one opened before keeps the panels as they start.
  // Adjusted while rendering: a new result resets panels the user has since changed, which no
  // value worked out from the props could do.
  const [openedFor, setOpenedFor] = useState(() => store.openedRun());
  if (result && result.run_id !== openedFor) {
    setOpenedFor(result.run_id);
    setView((v) => openOn(v, result));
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
  // From the summary: bring the page image and the field list into view. Instant, as everywhere
  // else: smooth scrolling is skipped in some embedded and background tabs.
  const reveal = () => split.current?.scrollIntoView({ behavior: "auto", block: "start" });

  /** Select a field everywhere: page, box, list row (scrolled to and briefly highlighted). */
  const select = (path: string | null, opts: { keepTab?: boolean; reveal?: boolean } = {}) => {
    setView((v) => locate(v, fieldsWithGaps, path, opts.keepTab));
    if (path && opts.reveal) reveal();
  };
  const setPage = (page: number) => setView((v) => ({ ...v, page, openNote: null }));
  const { page } = view;
  // What a profile runs, as the server plans it: the one the result came from, else the one about
  // to run.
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

  return (
    <div className="view">
      <PageHead title="Playground" intro="Extract one PDF with a pipeline and check what it read." />

      <Setup meta={meta} extraction={extraction} onRun={extract} />
      <JobProblem error={extraction.task.error} lost={extraction.task.lost} onCancelLost={extraction.cancelLost} />
      {goneJob && extraction.task.errorCode !== "job_gone" && (
        <p className="small muted" role="status">
          Job <span className="mono">{goneJob}</span> is no longer on the server (it was restarted).
        </p>
      )}
      {extraction.task.cancelled && (
        <p className="small muted" role="status">
          Cancelled: the extraction stopped before it finished.
        </p>
      )}

      {result && !extraction.task.running && (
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

      {!result && !extraction.task.running && (
        <Empty title="No extraction yet">Choose a document and a pipeline, then press Extract.</Empty>
      )}

      {/* While a new extraction runs, the last result stays for reference, dimmed and said to be
          the previous one, so it is never read as the new result. */}
      {result && extraction.task.running && (
        <p className={cx(styles["previous-note"], "small")} role="status">
          Below is the previous result, for <span className="mono">{result.filename}</span>, until this extraction
          finishes.
        </p>
      )}
      {result && (
        <ResultPanels
          result={result}
          previous={extraction.task.running}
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
          strategy={result && !extraction.task.running ? result.report.strategy : extraction.strategy}
          plan={planOf(result && !extraction.task.running ? result.config.file : extraction.runningProfile)}
          trace={extraction.task.running ? undefined : result?.report.agent_trace}
          timings={extraction.task.running ? undefined : result?.report.timings_s}
          running={extraction.task.running}
          runKey={result?.run_id}
          selected={agent}
          onSelect={setAgent}
        />
      </section>
    </div>
  );
}
