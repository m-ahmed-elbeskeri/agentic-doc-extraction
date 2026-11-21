import { useEffect, useState } from "react";

import type { Meta } from "../../api/types";
import { useElapsed } from "../../hooks/useElapsed";
import { usePipelineChoice } from "../../hooks/usePipelineChoice";
import { profileOf } from "../../lib/lookups";
import { useJobs } from "../../session/jobs";
import { usePlaygroundStore } from "../../session/playgroundStore";
import { useTask } from "../../session/task";

/** The sample to start on: the server's choice, else the first. */
const firstSample = (meta: Meta) =>
  meta.default_sample && meta.samples.includes(meta.default_sample) ? meta.default_sample : (meta.samples[0] ?? "");

/** What to extract and with what (a PDF or a sample, a profile and its overrides), and the
 *  extraction job itself. Both live in App (useJobs), so leaving the page, or reloading it, and
 *  coming back finds the setup that made the result and the job still going. */
export function useExtraction(meta: Meta) {
  const jobs = useJobs();
  const store = usePlaygroundStore();
  const [saved] = useState(() => store.readSetup());
  const [file, chooseFile] = useState<File | null>(saved?.file ?? null);
  // A PDF chosen before a reload, which the browser does not keep: named until another choice.
  const [lostFile, setLostFile] = useState(saved?.lostFile ?? null);
  const [sample, chooseSample] = useState(() =>
    saved && meta.samples.includes(saved.sample) ? saved.sample : firstSample(meta),
  );
  const pipeline = usePipelineChoice(meta, saved);
  const { profile, overrides } = pipeline;
  useEffect(() => store.writeSetup({ file, sample, profile, overrides }), [store, file, sample, profile, overrides]);
  const task = jobs.extraction;
  const job = useTask(task);
  const elapsed = useElapsed(job.since);

  const strategyOf = (file: string | null | undefined) => profileOf(meta, file)?.strategy;
  const args = () => ({
    opts: { file: file ?? undefined, sample: file ? undefined : sample, profile, overrides },
    strategy: pipeline.strategy,
  });

  return {
    /** What to extract and with what, as the form shows it. */
    setup: {
      file,
      setFile: (f: File | null) => {
        setLostFile(null);
        chooseFile(f);
      },
      sample,
      setSample: (s: string) => {
        setLostFile(null);
        chooseSample(s);
      },
      lostFile,
      pipeline,
    },
    /** The extraction task: running, its result and how the last run ended. */
    task: job,
    /** The running job's latest report (its place in the queue, its progress). */
    progress: job.progress,
    // While a job runs, the strategy it runs (the setup may since show another): as it was
    // started, else as its profile says (a job reopened from the URL), else the setup's.
    strategy: job.args?.strategy ?? strategyOf(job.progress?.profile) ?? pipeline.strategy,
    /** The profile the running job runs, or the setup's. */
    runningProfile: job.args?.opts.profile ?? job.progress?.profile ?? profile,
    elapsed,
    run: () => task.start(args()),
    /** Fetch the result of an earlier job again (a reload, a link): with the job's own settings,
     *  not the setup shown, which the job did not run and which stays as it is. */
    resume: (id: string) => task.resume({ opts: {}, strategy: null }, id),
    cancel: task.cancel,
    cancelLost: task.cancelLost,
  };
}

export type Extraction = ReturnType<typeof useExtraction>;
