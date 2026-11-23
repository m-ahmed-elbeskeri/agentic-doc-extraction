/** The way back above a page's title ("← All runs"). `onClick` lets a form ask about unsaved changes
 *  before it goes; the link still names where it leads, for a new tab or a screen reader. */
import type { MouseEvent, ReactNode } from "react";

import styles from "./Crumb.module.css";

export function Crumb({
  href,
  onClick,
  children,
}: {
  href: string;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
}) {
  return (
    <a href={href} className={styles["crumb"]} onClick={onClick}>
      ← {children}
    </a>
  );
}
