/** A status note that is always in the page, so a screen reader announces its text when it appears (a
 *  live region added together with its text is often not read). While there is nothing to say it is
 *  empty and visually hidden, so it takes no room. */
import type { ReactNode } from "react";

import { cx } from "@/lib/format";

const TONES = { muted: "small muted", bad: "small tone-bad", plain: "" } as const;

export function LiveNote({
  show,
  tone = "muted",
  as: Tag = "p",
  className,
  children,
}: {
  show: boolean;
  tone?: keyof typeof TONES;
  as?: "p" | "div" | "span";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag className={show ? cx(TONES[tone], className) || undefined : "sr-only"} role="status">
      {show && children}
    </Tag>
  );
}
