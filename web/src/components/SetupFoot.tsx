/** The foot of a setup card (the Playground's and Evaluate's): a line about what will run, and the
 *  button that runs it, which shows a spinner and progress while it runs, with Cancel beside it.
 *  Cancel stops the job on the server; while it stops, the button says so and Cancel waits. */
import type { ReactNode, RefObject } from "react";
import { useLayoutEffect, useRef } from "react";

import { href } from "../lib/routes";
import { Spinner } from "./feedback";
import { SafeButton } from "./SafeButton";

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
}: {
  children: ReactNode; // the line beside the button
  label: string;
  running: boolean;
  progress: string; // the button's text while running ("Extracting, 12s")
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
      <SafeButton
        ref={primary}
        type="button"
        className="primary"
        onClick={onRun}
        off={running || disabled}
        aria-busy={running}
      >
        {running ? (
          <>
            <Spinner decorative /> {stopping ? "Stopping…" : progress}
          </>
        ) : (
          label
        )}
      </SafeButton>
      {running && onCancel && <CancelButton onCancel={onCancel} stopping={stopping} back={primary} />}
    </div>
  );
}

/** Cancel, which stays focusable while the run stops, and gives its focus back to the run button
 *  when the run ends and it goes, rather than dropping it to the document body. */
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
    <SafeButton ref={self} type="button" className="small" onClick={onCancel} off={stopping}>
      Cancel
    </SafeButton>
  );
}
