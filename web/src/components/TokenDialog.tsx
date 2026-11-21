/** Asks for the server's API token when a request was refused for want of it (api/auth): a
 *  native modal dialog, so the page behind it is inert, focus stays inside and Escape declines.
 *  Every request refused while it is open waits on the one answer. */
import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { resumeSession, setTokenPrompt } from "../api/auth";
import { cx } from "../lib/format";
import styles from "./TokenDialog.module.css";

interface Ask {
  reason: string;
  answer: (token: string | null) => void;
}

export function TokenDialog() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [value, setValue] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    // A token kept from earlier in this tab: start the session again, so page images load.
    void resumeSession();
    setTokenPrompt((reason) => new Promise((resolve) => setAsk({ reason, answer: resolve })));
    return () => setTokenPrompt(null);
  }, []);
  useEffect(() => {
    const el = dialog.current;
    if (!ask || !el || el.open) return;
    el.showModal(); // the page behind goes inert; closing gives focus back where it was
    el.querySelector("input")?.focus();
  }, [ask]);

  const close = (token: string | null) => {
    ask?.answer(token);
    setAsk(null);
    setValue("");
    dialog.current?.close();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    close(value.trim() || null);
  };
  return (
    <dialog
      ref={dialog}
      className={cx(styles["token-dialog"], "card")}
      aria-labelledby={titleId}
      // Escape, or the browser closing it: declined.
      onCancel={(e) => {
        e.preventDefault();
        close(null);
      }}
    >
      {ask && (
        <form method="dialog" onSubmit={submit}>
          <h2 id={titleId}>This server needs its API token</h2>
          <p className="small muted">
            The server said: {ask.reason}. It is the value of <span className="mono">AGX_API_TOKEN</span> where the
            server was started; it is kept for this tab only.
          </p>
          <label className="stack-field">
            <span className="label">API token</span>
            <input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          <div className={styles["token-foot"]}>
            <button type="button" onClick={() => close(null)}>
              Cancel
            </button>
            <button type="submit" className="primary">
              Send again with the token
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
