import { useEffect, useState } from "react";

import type { Meta } from "@/api/types";
import { useElapsed } from "@/hooks/useElapsed";
import { usePipelineChoice } from "@/hooks/usePipelineChoice";
import { profileOf } from "@/lib/lookups";
import { useJobs } from "@/session/jobs";
import { usePlaygroundStore } from "@/session/playgroundStore";
import { useTask } from "@/session/task";

const firstSample = (meta: Meta) =>
  meta.default_sample && meta.samples.includes(meta.default_sample) ? meta.default_sample : (meta.samples[0] ?? "");

/** Extraction setup and job; both live in App (useJobs), so they survive leaving or reloading the page. */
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
    task: job,
    progress: job.progress,
    // The running job's strategy (the setup may since show another), else the setup's.
    strategy: job.args?.strategy ?? strategyOf(job.progress?.profile) ?? pipeline.strategy,
    runningProfile: job.args?.opts.profile ?? job.progress?.profile ?? profile,
    elapsed,
    run: () => task.start(args()),
    /** Refetch an earlier job's result with its own settings, not the setup shown. */
    resume: (id: string) => task.resume({ opts: {}, strategy: null }, id),
    cancel: task.cancel,
    cancelLost: task.cancelLost,
  };
}

export type Extraction = ReturnType<typeof useExtraction>;
