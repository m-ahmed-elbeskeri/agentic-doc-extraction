/** Every page's head, laid out one way: the title (a PageTitle) with any tag beside it, the
 *  intro line under it, anything else the page adds, and its actions (a button or two) to the
 *  right, at the foot of the text. */
import type { ReactNode } from "react";

import { cx } from "../lib/format";
import styles from "./PageHead.module.css";
import { PageTitle } from "./PageTitle";

export function PageHead({
  title,
  tag,
  intro,
  actions,
  children,
}: {
  title: string;
  tag?: ReactNode; // beside the title (a dataset's "default")
  intro?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode; // under the intro (a dataset's facts)
}) {
  return (
    <header className={cx(styles["page-head"], actions !== undefined && styles["with-actions"])}>
      <div className={styles["page-head-text"]}>
        {tag ? (
          <div className="run-head">
            <PageTitle>{title}</PageTitle>
            {tag}
          </div>
        ) : (
          <PageTitle>{title}</PageTitle>
        )}
        {intro && <p className={styles["page-intro"]}>{intro}</p>}
        {children}
      </div>
      {actions !== undefined && <div className="page-head-actions">{actions}</div>}
    </header>
  );
}
