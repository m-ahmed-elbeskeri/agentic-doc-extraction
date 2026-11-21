/** One environment setting on the Settings page: what it is, whether it is set and from where,
 *  and (when the server allows) a field to set, save or clear it. */
import { useRef, useState } from "react";

import type { EnvVar } from "../../api/types";
import { SafeButton } from "../../components/SafeButton";
import { Tag } from "../../components/Tag";
import { useAction } from "../../hooks/useAction";
import { useFolders } from "../../hooks/useFolders";
import { inFolder } from "../../lib/folders";
import { cx, messageOf } from "../../lib/format";
import styles from "./EnvRow.module.css";

// The setting that names the default profile (server/env.py lists it): chosen from the profiles
// rather than typed, so it gets a list instead of a text box.
const PROFILE_VAR = "AGX_CONFIG";

/** What a save did, in words. */
const doneText = (cleared: boolean, isPath: boolean, persist: boolean, dotenv: string): string => {
  if (cleared) return isPath ? "Back to the default." : "Cleared.";
  return persist ? `Saved to ${dotenv}.` : "Set for this server session.";
};

export function EnvRow({
  v,
  editable,
  dotenv,
  onSave,
  profiles,
}: {
  v: EnvVar;
  editable: boolean;
  dotenv: string; // the env file's name as the server lists it (EnvState.dotenv)
  onSave: (name: string, value: string | null, persist: boolean) => Promise<void>; // throws to refuse
  profiles: string[];
}) {
  const folders = useFolders();
  const [value, setValue] = useState("");
  const [persist, setPersist] = useState(false);
  // What the last save did; why one failed is the action's failure.
  const [done, setDone] = useState<string | null>(null);
  // The box (or the profile list): a save that went through empties it, which takes away the
  // Save button, and a clear takes away Clear; focus on either goes here first, not to the page.
  const field = useRef<HTMLInputElement | HTMLSelectElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const keepFocus = () => {
    const on = document.activeElement;
    if (on instanceof HTMLButtonElement && form.current?.contains(on)) field.current?.focus();
  };
  // `source` says ".env" for whichever env file the server reads; the row names that file.
  const sourceName = v.source === ".env" ? dotenv : "the environment";
  const saving = useAction(async (next: string | null) => {
    setDone(null);
    if (next === "") throw new Error("Enter a value first.");
    await onSave(v.name, next, next === null ? v.source === ".env" : persist);
    keepFocus();
    setValue("");
    setPersist(false);
    setDone(doneText(next === null, Boolean(v.kind), persist, dotenv));
  });
  const submit = (next: string | null) => void saving.run(next);
  const status =
    saving.failure !== null ? { ok: false, text: messageOf(saving.failure) } : done ? { ok: true, text: done } : null;
  return (
    <div className={styles["env-row"]}>
      <div className={styles["env-name"]}>
        <div className={styles["env-title"]}>
          <span className="mono">{v.name}</span>
          {v.kind ? (
            v.set ? (
              <Tag tone="good">changed</Tag>
            ) : (
              <Tag>default</Tag>
            )
          ) : v.set ? (
            <Tag tone="good">set</Tag>
          ) : (
            <Tag>not set</Tag>
          )}
          {v.set && !v.kind && (
            <span className="mono small muted">
              {v.preview}, from {sourceName}
            </span>
          )}
        </div>
        <div className="small muted">{v.help}</div>
        {/* The default needs no repeating (it is the placeholder); a changed or missing path does. */}
        {v.kind && (v.set || !v.exists) && (
          <div className={cx(styles["env-path"], "small")}>
            {v.set && (
              <>
                <span className="mono">{v.effective}</span>
                <span className="muted">, from {sourceName}</span>
              </>
            )}
            {!v.exists &&
              (v.must_exist ? (
                <span className="tone-bad">
                  {v.set ? ". " : ""}Missing: <span className="mono">{v.effective}</span>
                </span>
              ) : (
                <span className="muted">{v.set ? ". " : ""}Not created yet; it will be when first used.</span>
              ))}
          </div>
        )}
      </div>
      {editable && v.editable && (
        <form
          ref={form}
          className={styles["env-edit"]}
          onSubmit={(e) => {
            e.preventDefault();
            submit(value);
          }}
        >
          {v.name === PROFILE_VAR ? (
            <select
              ref={(el) => {
                field.current = el;
              }}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-label={`${v.name} value`}
            >
              <option value="">Choose a profile</option>
              {/* In the configs folder as the server finds it now, so the path resolves even after
                  the folder is moved (the server reads AGX_CONFIG from its working directory). */}
              {profiles.map((file) => (
                <option key={file} value={inFolder(folders.configs_dir, file)}>
                  {inFolder(folders.configs_dir, file)}
                </option>
              ))}
            </select>
          ) : (
            <input
              ref={(el) => {
                field.current = el;
              }}
              type={v.secret ? "password" : "text"}
              placeholder={
                v.kind
                  ? `Default: ${v.default}`
                  : v.set
                    ? "Paste a new value to replace it"
                    : v.secret
                      ? "Paste key"
                      : "Value"
              }
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setDone(null);
                saving.reset();
              }}
              autoComplete="off"
              aria-label={`${v.name} value`}
            />
          )}
          {value && (
            <label className="check small">
              <input
                type="checkbox"
                aria-label={`Also write ${v.name} to ${dotenv}`}
                checked={persist}
                onChange={(e) => setPersist(e.target.checked)}
              />{" "}
              also write to {dotenv}
            </label>
          )}
          {value && (
            <SafeButton type="submit" off={saving.pending}>
              {saving.pending ? "Saving" : persist ? `Save and write to ${dotenv}` : "Save for this session"}
            </SafeButton>
          )}
          {v.set && (
            <SafeButton type="button" className="link" off={saving.pending} onClick={() => submit(null)}>
              {v.kind ? "Use default" : "Clear"}
            </SafeButton>
          )}
          {status && (
            <span className={status.ok ? "small muted" : "small tone-bad"} role="status">
              {status.text}
            </span>
          )}
        </form>
      )}
    </div>
  );
}
