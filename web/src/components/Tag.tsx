/** A small labelled pill, and the pass/fail verdict as one. */
import type { ReactNode } from "react";

import { cx } from "../lib/format";

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={cx("tag", `tag-${tone}`)}>{children}</span>;
}

/** Whether a run or case met its gates, in a word and as a tag. */
export const passWord = (passed: boolean): string => (passed ? "passes" : "fails");

export const PassTag = ({ passed }: { passed: boolean }) => (
  <Tag tone={passed ? "good" : "bad"}>{passWord(passed)}</Tag>
);

/** A run's verdict: it passes, it fails, or it is not gated (a case had no gate to hold it to,
 *  so the run neither passes nor fails; the eval exits 1). Runs saved before `gated` was kept
 *  were gated. */
export type Verdict = "passes" | "fails" | "not gated";
export const verdictOf = (run: { passed: boolean; gated?: boolean }): Verdict =>
  run.passed ? "passes" : run.gated === false ? "not gated" : "fails";
export const verdictTone = (v: Verdict) => (v === "passes" ? "good" : v === "fails" ? "bad" : "warn");

export const VerdictTag = ({ run }: { run: { passed: boolean; gated?: boolean } }) => {
  const v = verdictOf(run);
  return <Tag tone={verdictTone(v)}>{v}</Tag>;
};
