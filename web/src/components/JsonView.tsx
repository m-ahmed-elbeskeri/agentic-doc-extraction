import { Fragment, useMemo } from "react";

import { jsonTokens } from "../lib/jsonTokens";
import styles from "./JsonView.module.css";

/** Small dependency-free JSON syntax highlighter. */
export function JsonView({ value }: { value: unknown }) {
  const parts = useMemo(() => jsonTokens(value), [value]);
  return (
    <pre className={styles["json"]}>
      {parts.map((p, i) =>
        p.c ? (
          <span key={i} className={p.c}>
            {p.t}
          </span>
        ) : (
          <Fragment key={i}>{p.t}</Fragment>
        ),
      )}
    </pre>
  );
}
