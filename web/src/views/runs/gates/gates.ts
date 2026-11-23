/** A case's gate as its run recorded it (`EvalCase.thresholds`), never from the dataset: its file may
 *  have changed, and only the server knows which gate applied. Older runs have only `passed`/`failures`. */
import type { CaseThresholds, EvalCase } from "@/api/types";
import { pct } from "@/lib/format";

/** A figure the gate checks, against its limit: a minimum, or (silent errors) a maximum. */
export interface GateCheck {
  name: "F1" | "critical fields" | "fields not flagged" | "silent errors" | "silent critical errors";
  value: number;
  limit: number;
  most: boolean; // the limit is a maximum
  ok: boolean;
}

/** The limits the case was judged by; null when it was not gated, or its run did not record them. */
export const thresholdsOf = (c: EvalCase): CaseThresholds | null => (c.gate === null ? null : (c.thresholds ?? null));

/** F1, critical-field accuracy and (when limited and counted) silent errors against the recorded limits. */
export function gateChecks(c: EvalCase): GateCheck[] {
  const t = thresholdsOf(c);
  if (!t) return [];
  const checks: Omit<GateCheck, "ok">[] = [
    { name: "F1", value: c.metrics.f1, limit: t.min_f1, most: false },
    { name: "critical fields", value: c.metrics.critical_accuracy, limit: t.min_critical_accuracy, most: false },
  ];
  const notFlagged = c.ops?.review.not_flagged_rate;
  if (typeof t.min_not_flagged === "number" && typeof notFlagged === "number")
    checks.push({ name: "fields not flagged", value: notFlagged, limit: t.min_not_flagged, most: false });
  const silent = c.review_quality?.silent_errors;
  if (t.max_silent_errors !== null && silent !== undefined)
    checks.push({ name: "silent errors", value: silent, limit: t.max_silent_errors, most: true });
  const silentCritical = c.review_quality?.silent_critical_errors;
  if (typeof t.max_silent_critical === "number" && silentCritical !== undefined)
    checks.push({ name: "silent critical errors", value: silentCritical, limit: t.max_silent_critical, most: true });
  return checks.map((check) => ({
    ...check,
    ok: check.most ? check.value <= check.limit : check.value >= check.limit,
  }));
}

export const figure = (check: Pick<GateCheck, "most">, x: number, digits?: number) =>
  check.most ? String(x) : pct(x, digits);
