import type { ReactNode } from "react";

import type { TagTone } from "@/domain/verdict";
import { passWord, verdictOf, verdictTone } from "@/domain/verdict";
import { cx } from "@/lib/format";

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
