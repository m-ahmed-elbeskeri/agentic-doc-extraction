/** A small labelled pill, and the pass/fail verdict as one. */
import type { ReactNode } from "react";

import { cx } from "../lib/format";
import type { TagTone } from "../lib/verdict";
import { passWord, verdictOf, verdictTone } from "../lib/verdict";

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: TagTone }) {
  return <span className={cx("tag", tone !== "neutral" && `tag-${tone}`)}>{children}</span>;
}

export const PassTag = ({ passed }: { passed: boolean }) => (
  <Tag tone={passed ? "good" : "bad"}>{passWord(passed)}</Tag>
);

export const VerdictTag = ({ run }: { run: { passed: boolean; gated?: boolean } }) => {
  const v = verdictOf(run);
  return <Tag tone={verdictTone(v)}>{v}</Tag>;
};
