/** "Runs per document": how many times the evaluation runs each document of the dataset. */
import type { Strategy } from "@/api/types";

// The server's bounds (contract/requests.json, EvalRequest.repeats).
export const MIN_REPEATS = 1;
export const MAX_REPEATS = 20;

/** The box's text as a run count, or null when it is not a whole number from 1 to 20. */
export function parseRepeats(text: string): number | null {
  const trimmed = text.trim();
  // Digits only: "2.5", "-1" and "1e1" are not a count someone typed on purpose.
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= MIN_REPEATS && n <= MAX_REPEATS ? n : null;
}

/** Why the run button is off while the box holds something else. */
export const REPEATS_PROBLEM = `Runs per document must be a whole number from ${MIN_REPEATS} to ${MAX_REPEATS}.`;

/** What running a document more than once is for, said for the chosen pipeline's strategy. */
export function repeatsHint(strategy: Strategy | undefined): string {
  const why =
    "Each document is run this many times. A model can answer differently from one run to the next, so the run " +
    "shows the average over the runs and how far apart they are: that tells you how reliable a setup is.";
  return strategy === "rules"
    ? `${why} This pipeline is offline (rules, no model): it gives the same answer every time, so 1 is enough.`
    : `${why} An offline pipeline gives the same answer every time, so 1 is enough for it.`;
}
