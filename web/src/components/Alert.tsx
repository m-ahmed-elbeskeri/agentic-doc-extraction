/** A message about something that went wrong: announced at once (role="alert"), or, for a soft
 *  one the user need not stop for, politely (role="status"). With `onRetry`, a way to try again. */
import type { ReactNode } from "react";

import { cx } from "../lib/format";

export function Alert({
  children,
  soft = false,
  onRetry,
  className,
}: {
  children: ReactNode;
  soft?: boolean;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div className={cx("alert", soft && "subtle", className)} role={soft ? "status" : "alert"}>
      {children}
      {onRetry && (
        <>
          {" "}
          <button type="button" className="link alert-retry" onClick={onRetry}>
            Try again
          </button>
        </>
      )}
    </div>
  );
}
