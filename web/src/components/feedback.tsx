import type { ReactNode } from "react";

import { cx } from "@/lib/format";

import { Alert } from "./Alert";
import styles from "./feedback.module.css";
import { PageTitle } from "./PageTitle";

export function Spinner({ decorative = false }: { decorative?: boolean }) {
  // Inside a control whose label already says it is working, it is decoration only.
  if (decorative) return <span className={styles["spinner"]} aria-hidden="true" />;
  return <span className={styles["spinner"]} role="status" aria-label="working" />;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles["empty"]}>
      <div className={styles["empty-title"]}>{title}</div>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cx("skeleton", i === rows - 1 && rows > 1 && "short")} />
      ))}
    </div>
  );
}

/** A page whose data is not in: `crumb`, then the error, or a skeleton under `title` while loading. */
export function PageLoading({
  crumb,
  title,
  error,
  onRetry,
  className,
}: {
  crumb: ReactNode;
  title: string;
  error: ReactNode; // why it could not be loaded; nothing while it loads
  onRetry?: () => void; // load it again (the error offers "Try again")
  className?: string;
}) {
  if (error)
    return (
      <div className={cx("view", className)}>
        {crumb}
        {/* The page's title still, so focus and the tab's name land on it, not on the body. */}
        <PageTitle>{title}</PageTitle>
        <Alert onRetry={onRetry}>{error}</Alert>
      </div>
    );
  return (
    <div className={cx("view", className)} aria-busy="true">
      {crumb}
      <PageTitle>{title}</PageTitle>
      <section className="card">
        <Skeleton />
      </section>
    </div>
  );
}
