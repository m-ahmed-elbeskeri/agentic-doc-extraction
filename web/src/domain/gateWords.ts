/** A gate's limits in words, shared by the run pages and the dataset page. */
import type { CaseThresholds } from "@/api/types";
import { pct } from "@/lib/format";

/** The limits in a few words ("F1 ≥ 95%, critical ≥ 100%, silent ≤ 0"), and in full. */
export function gateWords(t: CaseThresholds): { short: string; full: string } {
  const silent = t.max_silent_errors === null ? null : t.max_silent_errors;
  return {
    short: [
      `F1 ≥ ${pct(t.min_f1, 0)}`,
      `critical ≥ ${pct(t.min_critical_accuracy, 0)}`,
      ...(typeof t.min_not_flagged === "number" ? [`not flagged ≥ ${pct(t.min_not_flagged, 0)}`] : []),
      ...(silent === null ? [] : [`silent ≤ ${silent}`]),
      ...(typeof t.max_silent_critical === "number" ? [`silent critical ≤ ${t.max_silent_critical}`] : []),
    ].join(", "),
    full: [
      `F1 at least ${pct(t.min_f1, 0)}`,
      `critical fields at least ${pct(t.min_critical_accuracy, 0)}`,
      ...(t.require_schema_valid ? ["output schema-valid"] : []),
      ...(typeof t.min_not_flagged === "number"
        ? [`at least ${pct(t.min_not_flagged, 0)} of fields not flagged for review`]
        : []),
      ...(silent === null ? [] : [`at most ${silent} silent ${silent === 1 ? "error" : "errors"}`]),
      ...(typeof t.max_silent_critical === "number"
        ? [
            `at most ${t.max_silent_critical} silent ${t.max_silent_critical === 1 ? "error" : "errors"} in critical fields`,
          ]
        : []),
    ].join(", "),
  };
}
