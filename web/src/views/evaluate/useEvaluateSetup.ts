import { useEffect, useEffectEvent, useState } from "react";

import type { EvalRequest } from "@/api/client";
import type { JobStatus, Meta } from "@/api/types";
import type { PipelineChoice } from "@/hooks/usePipelineChoice";
import { usePipelineChoice } from "@/hooks/usePipelineChoice";
import { go, href } from "@/lib/routes";
import { useEvaluateStore } from "@/session/evaluateStore";
import { useJobs } from "@/session/jobs";
import type { TaskState } from "@/session/task";
import { useTask } from "@/session/task";

import { MIN_REPEATS, parseRepeats } from "./repeats";

/** What Evaluate runs with, and the evaluation job (useEvaluateSetup). */
export interface EvaluateSetup {
  pipeline: PipelineChoice;
  label: string;
  setLabel: (label: string) => void;
  /** The runs-per-document box as typed, so a half-typed value is not overwritten. */
  repeatsText: string;
  setRepeatsText: (text: string) => void;
  /** The count it holds, or null while it is not a whole number from 1 to 20. */
  repeats: number | null;
  /** The evaluation job (App's, from useJobs): running, its progress, how it ended. */
  task: TaskState<EvalRequest, JobStatus, unknown>;
  /** Starts an evaluation of `datasetFile` with the setup shown. */
  run: (datasetFile: string | null) => void;
  cancel: () => void;
  cancelLost: () => void;
}

/** Evaluate's setup, kept in its store as it changes (so leaving the page loses nothing), and the
 *  evaluation it starts. A finished run opens, if the page is still shown. */
export function useEvaluateSetup(meta: Meta): EvaluateSetup {
  const store = useEvaluateStore();
  const [saved] = useState(() => store.readSetup());
  const pipeline = usePipelineChoice(meta, saved);
  const { profile, overrides } = pipeline;
  const [label, setLabel] = useState(saved?.label ?? "");
  const [repeatsText, setRepeatsText] = useState(String(saved?.repeats ?? MIN_REPEATS));
  const repeats = parseRepeats(repeatsText);
  // Only a valid count is kept: leaving the page with a bad one brings back the default.
  useEffect(
    () => store.writeSetup({ profile, overrides, label, ...(repeats === null ? {} : { repeats }) }),
    [store, profile, overrides, label, repeats],
  );

  const jobs = useJobs();
  const task = jobs.evaluation;
  const state = useTask(task);
  // Opens the run only if this page is still shown, so a user who moved on is not pulled back.
  const opened = useEffectEvent((name: string) => go(href.run(name)));
  useEffect(() => task.onDone((res) => opened(res.name)), [task]);

  // The label was this run's: once the server has accepted the run (its first status), the box is
  // cleared for the next one. A refused run (429, a bad case) keeps it. This is done during render
  // (adjusting state when a prop changes), so no frame shows the old label beside the accepted run.
  const [acceptedSince, setAcceptedSince] = useState<number | null>(null);
  if (state.running && state.progress && state.since !== acceptedSince) {
    setAcceptedSince(state.since);
    if (state.args?.label && label.trim() === state.args.label) setLabel("");
  }

  return {
    pipeline,
    label,
    setLabel,
    repeatsText,
    setRepeatsText,
    repeats,
    task: state,
    // Once is the server's default, so 1 is left out of the request, as the label is when empty.
    run: (datasetFile) =>
      task.start({
        dataset_file: datasetFile,
        profile,
        overrides,
        label: label.trim() || undefined,
        repeats: repeats !== null && repeats > 1 ? repeats : undefined,
      }),
    cancel: task.cancel,
    cancelLost: task.cancelLost,
  };
}
