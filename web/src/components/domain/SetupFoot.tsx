/** A setup card's foot: what will run and its run button; while the server stops a job, Cancel waits. */
import type { ReactNode, RefObject } from "react";
import { useLayoutEffect, useRef } from "react";

import { AriaDisabledButton } from "@/components/ui/AriaDisabledButton";
import { Spinner } from "@/components/ui/Feedback";
import { duration } from "@/lib/format";
import { href } from "@/lib/routes";

/** Why the button is disabled when the chosen profile needs a key that is not set. */
export function NoKeyHint({ className }: { className?: string }) {
  return (
    <span className={className}>
      This pipeline calls a model and no API key is set for it. <a href={href.settings()}>Add one in Settings</a>.
    </span>
  );
}

export function SetupFoot({
  children,
  label,
  running,
  progress,
  disabled,
  onRun,
  onCancel,
  stopping = false,
  elapsed,
}: {
  children: ReactNode; // the line beside the button
  label: string;
  running: boolean;
  progress: string; // the button's text while running ("Extracting", "Queued, 2 ahead")
  elapsed: number; // seconds since the run started, shown beside the button
  disabled: boolean; // besides while running
  onRun: () => void;
  onCancel?: () => void; // stop the run (shown while it runs)
  stopping?: boolean; // Cancel was pressed and the server has not stopped the run yet
}) {
  const primary = useRef<HTMLButtonElement>(null);
  return (
    <div className="setup-foot">
      {children}
      {/* Never disabled outright: whoever pressed it keeps focus on it while it runs. */}
      <AriaDisabledButton
        ref={primary}
        type="button"
        className="primary"
        onClick={onRun}
        inactive={running || disabled}
        aria-busy={running}
      >
        {running ? (
          <>
            <Spinner decorative /> {stopping ? "Stopping…" : progress}
          </>
        ) : (
          label
        )}
      </AriaDisabledButton>
      {/* role=timer is aria-live=off: the ticks are not announced and the button's name stays put. */}
      {running && (
        <span className="small muted" role="timer" aria-label="Time taken">
          {duration(elapsed)}
        </span>
      )}
      {running && onCancel && <CancelButton onCancel={onCancel} stopping={stopping} back={primary} />}
    </div>
  );
}

/** Stays focusable while the run stops, then hands focus back to the run button, not the body. */
function CancelButton({
  onCancel,
  stopping,
  back,
}: {
  onCancel: () => void;
  stopping: boolean;
  back: RefObject<HTMLButtonElement | null>;
}) {
  const self = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = self.current;
    const run = back.current; // the run button, which stays when Cancel goes
    return () => {
      if (el && document.activeElement === el) queueMicrotask(() => run?.focus());
    };
  }, [back]);
  return (
    <AriaDisabledButton ref={self} type="button" className="small" onClick={onCancel} inactive={stopping}>
      Cancel
    </AriaDisabledButton>
  );
}
