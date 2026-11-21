/** A case's gate as its run recorded it: the limits it was judged by (`EvalCase.thresholds`) and
 *  the case's figures against them. Nothing here is worked out from the dataset: its file may have
 *  changed since the run, and only the server knows which gate applied. Older runs, which did not
 *  record their limits, have only the server's verdict (`passed`) and reasons (`failures`). Pure. */
import type { CaseThresholds, EvalCase } from "../../../api/types";
import { pct } from "../../../lib/format";

/** A figure the gate checks, against its limit: a minimum, or (silent errors) a maximum. */
export interface GateCheck {
  name: "F1" | "critical fields" | "silent errors";
  value: number;
  limit: number;
  most: boolean; // the limit is a maximum
  ok: boolean;
}

/** The limits the case was judged by; null when it was not gated, or its run did not record them. */
export const thresholdsOf = (c: EvalCase): CaseThresholds | null => (c.gate === null ? null : (c.thresholds ?? null));

/** The case's figures against its recorded limits: F1 and critical-field accuracy, and silent
 *  errors when the gate limits them (and the run counted them). None without recorded limits. */
export function gateChecks(c: EvalCase): GateCheck[] {
  const t = thresholdsOf(c);
  if (!t) return [];
  const checks: Omit<GateCheck, "ok">[] = [
    { name: "F1", value: c.metrics.f1, limit: t.min_f1, most: false },
    { name: "critical fields", value: c.metrics.critical_accuracy, limit: t.min_critical_accuracy, most: false },
  ];
  const silent = c.review_quality?.silent_errors;
  if (t.max_silent_errors !== null && silent !== undefined)
    checks.push({ name: "silent errors", value: silent, limit: t.max_silent_errors, most: true });
  return checks.map((check) => ({
    ...check,
    ok: check.most ? check.value <= check.limit : check.value >= check.limit,
  }));
}

/** A figure as the gate words it: a rate as a percentage, a count as a number. */
export const figure = (check: Pick<GateCheck, "most">, x: number, digits?: number) =>
  check.most ? String(x) : pct(x, digits);

/** The limits in a few words ("F1 ≥ 95%, critical ≥ 100%, silent ≤ 0"), and in full. */
export function gateWords(t: CaseThresholds): { short: string; full: string } {
  const silent = t.max_silent_errors === null ? null : t.max_silent_errors;
  return {
    short: [
      `F1 ≥ ${pct(t.min_f1, 0)}`,
      `critical ≥ ${pct(t.min_critical_accuracy, 0)}`,
      ...(silent === null ? [] : [`silent ≤ ${silent}`]),
    ].join(", "),
    full: [
      `F1 at least ${pct(t.min_f1, 0)}`,
      `critical fields at least ${pct(t.min_critical_accuracy, 0)}`,
      ...(t.require_schema_valid ? ["output schema-valid"] : []),
      ...(silent === null ? [] : [`at most ${silent} silent ${silent === 1 ? "error" : "errors"}`]),
    ].join(", "),
  };
}
