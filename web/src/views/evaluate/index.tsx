import { useEffect, useEffectEvent, useId, useState } from "react";

import { queries } from "@/api/queries";
import type { Meta } from "@/api/types";
import { useApi } from "@/api/useApi";
import { Alert } from "@/components/Alert";
import { Skeleton } from "@/components/feedback";
import { JobProblem } from "@/components/JobProblem";
import { PageHead } from "@/components/PageHead";
import { PipelinePicker } from "@/components/PipelinePicker";
import { RunsTable } from "@/components/RunsTable";
import { NoKeyHint, SetupFoot } from "@/components/SetupFoot";
import { useElapsed } from "@/hooks/useElapsed";
import { usePipelineChoice } from "@/hooks/usePipelineChoice";
import { cx, plural, secs, usd } from "@/lib/format";
import { defaultDataset, profileOf } from "@/lib/lookups";
import { queueLabel } from "@/lib/queueLabel";
import { go, href } from "@/lib/routes";
import { useEvaluateStore } from "@/session/evaluateStore";
import { useJobs } from "@/session/jobs";
import { useTask } from "@/session/task";

import { DatasetPicker } from "./DatasetPicker";
import { estimateScope, lastRunLike, scaledTo } from "./estimate";
import styles from "./evaluate.module.css";
import { MAX_REPEATS, MIN_REPEATS, parseRepeats, REPEATS_PROBLEM, repeatsHint } from "./repeats";
import { runningText } from "./runningText";
import { useDataset } from "./useDataset";

export function EvaluatePage({ meta }: { meta: Meta }) {
  const store = useEvaluateStore();
  const [saved] = useState(() => store.readSetup());
  const datasetChoice = useDataset();
  // Refetched on each visit so runs made from the command line count too.
  const runs = useApi(queries.runs(), { refetchOnMount: true }).data;
  const {
    data: dataset,
    error: datasetError,
    reload: reloadDataset,
  } = useApi(datasetChoice.file ? queries.dataset(datasetChoice.file) : null);
  // The request names no cases (meaning all), so cases added since load are scored too.
  const caseCount = dataset?.cases.length ?? 0;
  const pipeline = usePipelineChoice(meta, saved);
  const { profile, overrides, blocked } = pipeline;
  const [label, setLabel] = useState(saved?.label ?? "");
  // The box's text, so a half-typed value is not overwritten; null below while it is not a valid count.
  const [repeatsText, setRepeatsText] = useState(String(saved?.repeats ?? MIN_REPEATS));
  const repeats = parseRepeats(repeatsText);
  // Only a valid count is kept: leaving the page with a bad one brings back the default.
  useEffect(
    () => store.writeSetup({ profile, overrides, label, ...(repeats === null ? {} : { repeats }) }),
    [store, profile, overrides, label, repeats],
  );
  const repeatsId = useId();
  const strategy = profileOf(meta, profile)?.strategy;
  const task = useJobs().evaluation;
  const { running, since, error, progress: job, stopping, cancelled, lost, args: request } = useTask(task);
  const elapsed = useElapsed(since);
  const similarRun = lastRunLike(runs, profile, datasetChoice.file, defaultDataset(datasetChoice.list));
  const estimate = similarRun && dataset && repeats !== null ? scaledTo(similarRun, caseCount, repeats) : null;

  // Opens the run only if this page is still shown, so a user who moved on is not pulled back.
  const opened = useEffectEvent((name: string) => go(href.run(name)));
  useEffect(() => task.onDone((res) => opened(res.name)), [task]);

  // Once is the server's default, so 1 is left out of the request, as the label is when empty.
  const run = () =>
    task.start({
      dataset_file: datasetChoice.file,
      profile,
      overrides,
      label: label.trim() || undefined,
      repeats: repeats !== null && repeats > 1 ? repeats : undefined,
    });
  // The label was this run's: once the server has accepted the run (its first status), the box is
  // cleared for the next one. A refused run (429, a bad case) keeps it. Done during render, as React's
  // "adjusting state when a prop changes", so no frame shows the old label beside the accepted run.
  const [acceptedSince, setAcceptedSince] = useState<number | null>(null);
  if (running && job && since !== acceptedSince) {
    setAcceptedSince(since);
    if (request?.label && label.trim() === request.label) setLabel("");
  }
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
            View this dataset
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
          onRun={run}
          onCancel={task.cancel}
        >
          {running && (
            <span className="muted small" role="status">
              {job?.progress ?? (job?.status === "queued" ? "Waiting in the queue" : "Starting")}
            </span>
          )}
          {runningLine && <span className="muted small">{runningLine}</span>}
          <span className="muted small" hidden={running}>
            {dataset
              ? `${dataset.name}: ${plural(caseCount, "case")}`
              : datasetError
                ? "dataset not loaded"
                : "loading the dataset"}{" "}
            · {pipeline.name}
            {repeats === null ? null : estimate ? (
              <>
                {" "}
                {estimate.scaled
                  ? `· about ${secs(estimate.elapsed_s)} and ${usd(estimate.usd)} for ${estimateScope(caseCount, repeats)}, by the last run of this pipeline`
                  : `· last run of this pipeline${repeats > 1 ? `, also ${estimateScope(caseCount, repeats)},` : ""} took ${secs(estimate.elapsed_s)} and cost ${usd(estimate.usd)}`}
              </>
            ) : (
              runs && datasetChoice.file && <> · no earlier run of this pipeline to estimate time and cost from</>
            )}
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
      <JobProblem error={error} lost={lost} onCancelLost={task.cancelLost} />
      {/* Always there, so the note is announced when it appears; sr-only keeps it out of the layout while empty. */}
      <p className={cancelled ? "small muted" : "sr-only"} role="status">
        {cancelled && "Cancelled: the evaluation stopped, and no run was saved."}
      </p>

      <section className="card">
        <div className="card-head">
          <h2>Recent runs</h2>
          <a className="small" href={href.runs()}>
            All runs
          </a>
        </div>
        <RunsTable runs={runs && runs.slice(0, 3)} empty="Run an evaluation above to see it here." compact />
      </section>
    </div>
  );
}
