import { useCallback, useEffect, useState } from "react";

import type { ExtractResponse, JobStatus, Meta, Strategy } from "@/api/types";
import { profileOf } from "@/domain/metaLookups";
import { useElapsed } from "@/hooks/useElapsed";
import type { PipelineChoice } from "@/hooks/usePipelineChoice";
import { usePipelineChoice } from "@/hooks/usePipelineChoice";
import { hashParams } from "@/lib/address";
import type { ExtractionArgs } from "@/session/jobs";
import { useJobs } from "@/session/jobs";
import { usePlaygroundStore } from "@/session/playgroundStore";
import type { TaskState } from "@/session/task";
import { useTask } from "@/session/task";

const firstSample = (meta: Meta) =>
  meta.default_sample && meta.samples.includes(meta.default_sample) ? meta.default_sample : (meta.samples[0] ?? "");

/** What the Playground extracts with, and the extraction job (useExtraction). */
export interface Extraction {
  /** The document and pipeline chosen, kept in the playground store as they change. */
  setup: {
    file: File | null; // a PDF dropped, which takes the place of a sample
    setFile: (file: File | null) => void;
    sample: string; // the server's sample used when no file is chosen
    setSample: (sample: string) => void;
    lostFile: string | null; // a PDF chosen before a reload, which the browser does not keep
    pipeline: PipelineChoice;
  };
  /** The extraction job (App's, from useJobs): running, its progress, error and last result. */
  task: TaskState<ExtractionArgs, JobStatus, ExtractResponse>;
  /** The running job's strategy (the setup may since show another), else the setup's. */
  strategy: Strategy;
  /** The running job's profile file, else the setup's. */
  runningProfile: string;
  /** Seconds since the running job started (0 when none runs). */
  elapsed: number;
  /** Starts an extraction with the setup shown. */
  run: () => void;
  cancel: () => void;
  /** Cancels a job the last run lost track of. */
  cancelLost: () => void;
}

/** Extraction setup and job; both live in App (useJobs), so they survive leaving or reloading the page. */
export function useExtraction(meta: Meta): Extraction {
  const jobs = useJobs();
  const store = usePlaygroundStore();
  const [saved] = useState(() => store.readSetup());
  const [file, chooseFile] = useState<File | null>(saved?.file ?? null);
  // A PDF chosen before a reload, which the browser does not keep: named until another choice.
  const [lostFile, setLostFile] = useState(saved?.lostFile ?? null);
  const [chosenSample, chooseSample] = useState(saved?.sample ?? null);
  // Checked on every render, as meta can reload without the chosen sample.
  const sample = chosenSample && meta.samples.includes(chosenSample) ? chosenSample : firstSample(meta);
  const pipeline = usePipelineChoice(meta, saved);
  const { profile, overrides } = pipeline;
  useEffect(() => store.writeSetup({ file, sample, profile, overrides }), [store, file, sample, profile, overrides]);
  const task = jobs.extraction;
  const job = useTask(task);
  const elapsed = useElapsed(job.since);

  const strategyOf = (file: string | null | undefined) => profileOf(meta, file)?.strategy;
  // Stable, so children and effects that take them do not redo their work each render.
  const setFile = useCallback((f: File | null) => {
    setLostFile(null);
    chooseFile(f);
  }, []);
  const setSample = useCallback((s: string) => {
    setLostFile(null);
    chooseSample(s);
  }, []);
  const strategy = pipeline.strategy;
  const run = useCallback(
    () =>
      task.start({
        opts: { file: file ?? undefined, sample: file ? undefined : sample, profile, overrides },
        strategy,
        from: hashParams().get("job"), // the result shown as it starts (resultAddress)
      }),
    [task, file, sample, profile, overrides, strategy],
  );

  return {
    setup: {
      file,
      setFile,
      sample,
      setSample,
      lostFile,
      pipeline,
    },
    task: job,
    strategy: job.args?.strategy ?? strategyOf(job.progress?.profile) ?? pipeline.strategy,
    runningProfile: job.args?.opts.profile ?? job.progress?.profile ?? profile,
    elapsed,
    run,
    cancel: task.cancel,
    cancelLost: task.cancelLost,
  };
}
