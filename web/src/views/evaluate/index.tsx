/** The Evaluate page: a dataset, a pipeline and its settings, and the run over every case. */
import { useEffect, useEffectEvent, useState } from "react";

import { queries } from "../../api/queries";
import type { Meta } from "../../api/types";
import { useApi } from "../../api/useApi";
import { Alert } from "../../components/Alert";
import { Skeleton } from "../../components/feedback";
import { JobProblem } from "../../components/JobProblem";
import { PageHead } from "../../components/PageHead";
import { PipelinePicker } from "../../components/PipelinePicker";
import { RunsTable } from "../../components/RunsTable";
import { NoKeyHint, SetupFoot } from "../../components/SetupFoot";
import { useElapsed } from "../../hooks/useElapsed";
import { usePipelineChoice } from "../../hooks/usePipelineChoice";
import { plural, secs, usd } from "../../lib/format";
import { defaultDataset } from "../../lib/lookups";
import { queueLabel } from "../../lib/queueLabel";
import { href } from "../../lib/routes";
import { useJobs } from "../../session/jobs";
import { useTask } from "../../session/task";
import { DatasetPicker } from "./DatasetPicker";
import { lastRunLike, scaledTo } from "./estimate";
import { runningText } from "./runningText";
import { useDataset } from "./useDataset";

export function Evaluate({ meta, onOpenRun }: { meta: Meta; onOpenRun: (name: string) => void }) {
  const ds = useDataset();
  // Loaded again on each visit, as the Runs page does: runs made from the command line count for
  // the estimate and the recent runs below.
  const runs = useApi(queries.runs(), { refetchOnMount: true }).data;
  const {
    data: dataset,
    error: datasetError,
    reload: reloadDataset,
  } = useApi(ds.file ? queries.dataset(ds.file) : null);
  // An evaluation runs every case of the dataset: the request names none, which the server reads
  // as all of them, so a case added since the page loaded is scored too.
  const caseCount = dataset?.cases.length ?? 0;
  const pipeline = usePipelineChoice(meta);
  const { profile, overrides, blocked } = pipeline;
  const [label, setLabel] = useState("");
  const task = useJobs().evaluation;
  const { running, since, error, progress: job, stopping, cancelled, lost, args: request } = useTask(task);
  const elapsed = useElapsed(since);
  const like = lastRunLike(runs, profile, ds.file, defaultDataset(ds.list));
  const estimate = like && dataset ? scaledTo(like, caseCount) : null;

  // An evaluation can take minutes: it opens its run only if this page is still shown when it
  // finishes, so a user who has moved on is not pulled back.
  const opened = useEffectEvent((name: string) => onOpenRun(name));
  useEffect(() => task.onDone((res) => opened(res.name)), [task]);

  const run = () => {
    task.start({ dataset_file: ds.file, profile, overrides, label: label.trim() || undefined });
    setLabel(""); // the label was this run's; the next starts unlabelled
  };
  // What the running evaluation was asked to do, whatever the pickers show now.
  const runningLine = running && request ? runningText(request, meta, ds.list) : null;

  return (
    <div className="view">
      <PageHead title="Evaluate" intro="Score a pipeline against a dataset's hand-labelled cases." />

      <section className="card setup setup-2">
        <div className="setup-col">
          <DatasetPicker list={ds.list} file={ds.file} onChoose={ds.choose} />
          {/* A skeleton only while something is still loading: a failure says so below. */}
          {!dataset && !datasetError && !ds.error && Boolean(ds.file) && <Skeleton rows={1} />}
          {ds.list?.length === 0 && !ds.error && <span className="muted small">No datasets yet.</span>}
          <a className="small" href={ds.file ? href.dataset(ds.file) : href.datasets()}>
            View this dataset
          </a>
          <label className="stack-field">
            <span className="label">Run label</span>
            <input
              type="text"
              placeholder="optional, e.g. lower threshold"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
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
          progress={queueLabel(job, elapsed, "Running")}
          stopping={stopping}
          disabled={!caseCount || blocked}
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
            {dataset ? `${dataset.name}: ` : ""}
            {plural(caseCount, "case")} · {pipeline.name}
            {estimate ? (
              <>
                {" "}
                {estimate.scaled
                  ? `· about ${secs(estimate.elapsed_s)} and ${usd(estimate.usd)} for ${plural(caseCount, "case")}, by the last run of this pipeline`
                  : `· last run of this pipeline took ${secs(estimate.elapsed_s)} and cost ${usd(estimate.usd)}`}
              </>
            ) : (
              // Said only once the runs and the dataset are known: while loading, nothing.
              runs && ds.file && <> · no earlier run of this pipeline to estimate time and cost from</>
            )}
          </span>
          {blocked && <NoKeyHint className="small hint-text" />}
        </SetupFoot>
      </section>
      {ds.error && <Alert>Could not load the datasets: {ds.error}</Alert>}
      {datasetError && <Alert onRetry={reloadDataset}>Could not load the dataset: {datasetError}</Alert>}
      <JobProblem error={error} lost={lost} onCancelLost={task.cancelLost} />
      {cancelled && (
        <p className="small muted" role="status">
          Cancelled: the evaluation stopped, and no run was saved.
        </p>
      )}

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
