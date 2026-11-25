import { useId, useMemo } from "react";

import { queries } from "@/api/queries";
import type { Meta } from "@/api/types";
import { useApi } from "@/api/useApi";
import { JobProblem } from "@/components/domain/JobProblem";
import { PipelinePicker } from "@/components/domain/PipelinePicker";
import { RunsTable } from "@/components/domain/RunsTable";
import { NoKeyHint, SetupFoot } from "@/components/domain/SetupFoot";
import { Alert } from "@/components/ui/Alert";
import { Skeleton } from "@/components/ui/Feedback";
import { LiveNote } from "@/components/ui/LiveNote";
import { PageHead } from "@/components/ui/PageHead";
import { defaultDataset, profileOf } from "@/domain/metaLookups";
import { queueLabel } from "@/domain/queueLabel";
import { useElapsed } from "@/hooks/useElapsed";
import { cx } from "@/lib/format";
import { href } from "@/lib/routes";

import { DatasetPicker } from "./DatasetPicker";
import { lastRunLike, scaledTo } from "./estimate";
import styles from "./evaluate.module.css";
import { MAX_REPEATS, MIN_REPEATS, REPEATS_PROBLEM, repeatsHint } from "./repeats";
import { runningText } from "./runningText";
import { setupLine } from "./setupLine";
import { useDataset } from "./useDataset";
import { useEvaluateSetup } from "./useEvaluateSetup";

export function EvaluatePage({ meta }: { meta: Meta }) {
  const setup = useEvaluateSetup(meta);
  const { pipeline, label, setLabel, repeatsText, setRepeatsText, repeats, task } = setup;
  const datasetChoice = useDataset();
  // Refetched on each visit so runs made from the command line count too.
  const loadedRuns = useApi(queries.runs(), { refetchOnMount: true });
  const runs = loadedRuns.data;
  const runsFailed = loadedRuns.error !== null && runs === null;
  // The same array while the list is unchanged, so the table's sorting and ticks are not redone each render.
  const recent = useMemo(() => runs?.slice(0, 3) ?? null, [runs]);
  const {
    data: dataset,
    error: datasetError,
    reload: reloadDataset,
  } = useApi(datasetChoice.file ? queries.dataset(datasetChoice.file) : null);
  // The request names no cases (meaning all), so cases added since load are scored too.
  const caseCount = dataset?.cases.length ?? 0;
  const { profile, overrides, blocked } = pipeline;
  const repeatsId = useId();
  const strategy = profileOf(meta, profile)?.strategy;
  const { running, since, error, progress: job, stopping, cancelled, lost, args: request } = task;
  const elapsed = useElapsed(since);
  const similarRun = lastRunLike(runs, profile, datasetChoice.file, defaultDataset(datasetChoice.list));
  const estimate = similarRun && dataset && repeats !== null ? scaledTo(similarRun, caseCount, repeats) : null;

  // From the request, not the pickers, which may have changed since.
  const runningLine = running && request ? runningText(request, meta, datasetChoice.list) : null;

  return (
    <div className="view">
      <PageHead title="Evaluate" intro="Score a pipeline against a dataset's hand-labelled cases." />

      <section className="card setup setup-2">
        <div className="setup-col">
          <DatasetPicker list={datasetChoice.list} file={datasetChoice.file} onChoose={datasetChoice.choose} />
          {/* A skeleton only while something is still loading: a failure says so below. */}
          {!dataset && !datasetError && !datasetChoice.error && Boolean(datasetChoice.file) && <Skeleton rows={1} />}
          {datasetChoice.list?.length === 0 && !datasetChoice.error && (
            <span className="muted small">No datasets yet.</span>
          )}
          <a className="small" href={datasetChoice.file ? href.dataset(datasetChoice.file) : href.datasets()}>
            {datasetChoice.file ? "View this dataset" : "View the datasets"}
          </a>
          <div className={styles["run-fields"]}>
            <label className="stack-field">
              <span className="label">Run label</span>
              <input
                type="text"
                placeholder="optional, e.g. lower threshold"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <label className={cx("stack-field", styles["repeats"])}>
              <span className="label">Runs per document</span>
              <input
                type="number"
                inputMode="numeric"
                min={MIN_REPEATS}
                max={MAX_REPEATS}
                step={1}
                value={repeatsText}
                onChange={(e) => setRepeatsText(e.target.value)}
                aria-invalid={repeats === null || undefined}
                aria-describedby={`${repeatsId}-hint${repeats === null ? ` ${repeatsId}-problem` : ""}`}
              />
            </label>
          </div>
          <span className="muted small" id={`${repeatsId}-hint`}>
            {repeatsHint(strategy)}
          </span>
        </div>
        <div className="setup-col">
          <div className="label">Pipeline</div>
          <PipelinePicker
            meta={meta}
            profile={profile}
            onProfile={pipeline.setProfile}
            overrides={overrides}
            onOverrides={pipeline.setOverrides}
          />
        </div>
        <SetupFoot
          label="Run evaluation"
          running={running}
          progress={queueLabel(job, "Running")}
          elapsed={elapsed}
          stopping={stopping}
          disabled={!caseCount || blocked || repeats === null}
          onRun={() => setup.run(datasetChoice.file)}
          onCancel={setup.cancel}
        >
          {running && (
            <span className="muted small" role="status">
              {job?.progress ?? (job?.status === "queued" ? "Waiting in the queue" : "Starting")}
            </span>
          )}
          {runningLine && <span className="muted small">{runningLine}</span>}
          <span className="muted small" hidden={running}>
            {setupLine({
              dataset: dataset ? { name: dataset.name, cases: caseCount } : null,
              datasetFailed: datasetError !== null,
              datasetChosen: datasetChoice.file !== null,
              pipeline: pipeline.name,
              repeats,
              estimate,
              runs: runs ? "loaded" : runsFailed ? "failed" : "loading",
            })}
          </span>
          {blocked && <NoKeyHint className="small hint-text" />}
          {repeats === null && (
            <span className="small hint-text" id={`${repeatsId}-problem`}>
              {REPEATS_PROBLEM}
            </span>
          )}
        </SetupFoot>
      </section>
      {datasetChoice.error && <Alert>Could not load the datasets: {datasetChoice.error}</Alert>}
      {datasetError && <Alert onRetry={reloadDataset}>Could not load the dataset: {datasetError}</Alert>}
      <JobProblem error={error} lost={lost} onCancelLost={setup.cancelLost} />
      <LiveNote show={cancelled}>Cancelled: the evaluation stopped, and no run was saved.</LiveNote>

      <section className="card">
        <div className="card-head">
          <h2>Recent runs</h2>
          <a className="small" href={href.runs()}>
            All runs
          </a>
        </div>
        {runsFailed ? (
          <Alert onRetry={loadedRuns.reload}>Could not load the runs: {loadedRuns.error}</Alert>
        ) : (
          <RunsTable runs={recent} empty="Run an evaluation above to see it here." compact />
        )}
      </section>
    </div>
  );
}
