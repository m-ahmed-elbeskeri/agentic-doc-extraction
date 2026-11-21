/** Comparing two runs: what differs between their setups, for the compare bar. */
import type { EvalResult } from "../../../api/types";

/** Settings that differ between two runs, for the comparison line. An override is named by its
 *  last part ("escalate below"), or by its full key when two overrides share that last part. */
export function configDiff(a: EvalResult, b: EvalResult): [string, string, string][] {
  const overrideKeys = [...new Set([a, b].flatMap((r) => Object.keys(r.config?.overrides ?? {})))];
  const lastPart = (key: string) => key.split(".").pop() ?? key;
  const shared = (key: string) => overrideKeys.filter((other) => lastPart(other) === lastPart(key)).length > 1;
  const nameOf = (key: string) => (shared(key) ? key : lastPart(key)).replace(/_/g, " ");
  const flat = (r: EvalResult): Record<string, string> => {
    const config = r.config ?? {};
    const out: Record<string, string> = { pipeline: config.name ?? r.strategy, model: config.model ?? "none" };
    if (config.effort) out.effort = config.effort;
    for (const [key, value] of Object.entries(config.overrides ?? {})) out[nameOf(key)] = String(value);
    return out;
  };
  const x = flat(a);
  const y = flat(b);
  return [...new Set([...Object.keys(x), ...Object.keys(y)])]
    .filter((k) => x[k] !== y[k])
    .map((k) => [k, x[k] ?? "default", y[k] ?? "default"]);
}
