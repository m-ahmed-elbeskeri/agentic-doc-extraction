/** A case's gate in words, from what its run recorded: the limits and the figures they judge,
 *  and, for a case that failed, the server's reasons. */
import type { EvalCase } from "../../../api/types";
import { plural } from "../../../lib/format";
import { figure, gateChecks, thresholdsOf } from "./gates";

/** The server's reasons a case failed its gate ("f1 0.936 < min_f1 0.950"); nothing when it passed. */
export function Failures({ evalCase }: { evalCase: EvalCase }) {
  if (evalCase.passed || evalCase.gate === null || !evalCase.failures.length) return null;
  return <span className="tone-bad">failed: {evalCase.failures.join("; ")}</span>;
}

/** The gate against a case: "Gate: F1 ≥ 95% (93.6%) · critical fields ≥ 100% (100.0%)", a missed
 *  figure in red, then why it failed. */
export function GateChecks({ evalCase }: { evalCase: EvalCase }) {
  if (evalCase.gate === null) return <>not gated</>;
  const checks = gateChecks(evalCase);
  const t = thresholdsOf(evalCase);
  if (!checks.length)
    // An older run: the verdict and reasons are all it kept.
    return evalCase.passed ? <>passes its gate</> : <Failures evalCase={evalCase} />;
  return (
    <>
      Gate:{" "}
      {checks.map((check, i) => (
        <span key={check.name}>
          {i > 0 && " · "}
          {check.name} {check.most ? "≤" : "≥"} {figure(check, check.limit, 0)} (
          <span className={check.ok ? undefined : "tone-bad"}>{figure(check, check.value)}</span>)
        </span>
      ))}
      {t?.require_schema_valid && !evalCase.schema_valid && (
        <span className="tone-bad"> · output not schema-valid</span>
      )}
      {evalCase.regressions.length > 0 && (
        <span className="tone-bad"> · {plural(evalCase.regressions.length, "field")} worse than the baseline</span>
      )}
      {!evalCase.passed && (
        <>
          {" · "}
          <Failures evalCase={evalCase} />
        </>
      )}
    </>
  );
}

/** A case's gate figures in a sentence: "F1 93.6% (needs 95%), critical fields 100.0% (needs
 *  100%)", a missed figure marked with `miss`; for a case that failed, the server's reasons too. */
export function GateFigures({ evalCase, miss }: { evalCase: EvalCase; miss?: string }) {
  const checks = gateChecks(evalCase);
  return (
    <>
      {checks.map((check, i) => (
        <span key={check.name}>
          {i > 0 && ", "}
          {check.name} <span className={check.ok ? undefined : miss}>{figure(check, check.value)}</span> (
          {check.most ? "at most" : "needs"} {figure(check, check.limit, 0)})
        </span>
      ))}
      {!evalCase.passed && evalCase.gate !== null && (
        <>
          {checks.length > 0 && "; "}
          <Failures evalCase={evalCase} />
        </>
      )}
    </>
  );
}
