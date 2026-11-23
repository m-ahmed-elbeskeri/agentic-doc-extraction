/** Asks for the API token after a refusal (api/auth). A native modal: the page is inert, focus stays
 *  inside and Escape declines. Every request refused meanwhile waits on the one answer. */
import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { resumeSession, setTokenPrompt, UNREACHABLE } from "@/api/auth";
import { AriaDisabledButton } from "@/components/ui/AriaDisabledButton";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { cx } from "@/lib/format";

import styles from "./TokenDialog.module.css";

interface Ask {
  reason: string;
  answer: (token: string | null) => void;
}

export function TokenDialog() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [value, setValue] = useState("");
  // The token sent is being checked (POST /api/session): the dialog stays, busy, until the answer.
  const [checking, setChecking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    // A token kept from earlier in this tab: start the session again, so page images load.
    void resumeSession();
    let pending: ((token: string | null) => void) | null = null;
    setTokenPrompt(
      (reason) =>
        new Promise((resolve) => {
          pending = resolve;
          // Asked again (the token was refused, or could not be checked): a fresh box, saying why.
          setChecking(false);
          setValue("");
          setAsk({ reason, answer: resolve });
        }),
      () => {
        pending = null;
        setChecking(false);
        setValue("");
        setAsk(null);
      },
    );
    return () => {
      setTokenPrompt(null);
      // Unmounted with the question open: declined, so the requests waiting on it settle (as 401s).
      pending?.(null);
    };
  }, []);

  const close = (token: string | null) => {
    ask?.answer(token);
    setAsk(null);
    setValue("");
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (checking) return; // Enter in the box while the last token is checked
    const token = value.trim();
    if (!token) return close(null);
    setChecking(true);
    ask?.answer(token);
  };
  return (
    <ModalDialog
      open={ask !== null}
      className={cx(styles["token-dialog"], "card")}
      labelledBy={titleId}
      initialFocus={input}
      // Escape, or the browser closing it: declined; but not while the token given is being checked,
      // as the question is answered already (it would only open again on a refusal).
      onCancel={() => {
        if (!checking) close(null);
      }}
    >
      {ask && (
        <form method="dialog" onSubmit={submit} aria-busy={checking}>
          <h2 id={titleId}>This server needs its API token</h2>
          {ask.reason === UNREACHABLE && (
            <p className="small tone-bad" role="alert">
              The server could not be reached to check that token: the network failed or it took too long. The token was
              not kept. Check that the server is running, then send it again.
            </p>
          )}
          <p className="small muted">
            {ask.reason === UNREACHABLE ? "" : `The server said: ${ask.reason}. `}It is the value of{" "}
            <span className="mono">AGX_API_TOKEN</span> where the server was started; it is kept for this tab only.
          </p>
          <label className="stack-field">
            <span className="label">API token</span>
            <input
              ref={input}
              type="password"
              autoComplete="off"
              value={value}
              readOnly={checking}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <div className={styles["token-foot"]}>
            <AriaDisabledButton type="button" inactive={checking} onClick={() => close(null)}>
              Cancel
            </AriaDisabledButton>
            <AriaDisabledButton type="submit" className="primary" inactive={checking}>
              {checking ? "Checking the token" : "Send again with the token"}
            </AriaDisabledButton>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
