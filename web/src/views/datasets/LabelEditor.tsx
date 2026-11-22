/** Edit a case's golden label as JSON: only its document, which the server checks against the form's
 *  schema and writes to the case's golden file. Gates, description and notes are not edited here. */
import type { FormEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { api } from "@/api/client";
import { Alert } from "@/components/Alert";
import { SafeButton } from "@/components/SafeButton";
import { schemaErrorsOf } from "@/components/schemaErrors";
import { useAction } from "@/hooks/useAction";
import { messageOf } from "@/lib/errors";
import { leaveGuards } from "@/lib/leaveGuards";

import { DISCARD_LABEL, readLabel } from "./helpers";
import styles from "./LabelEditor.module.css";

/** The server's refusal: its 422 schema errors, path by path, or its message. */
function objection(failure: unknown): ReactNode {
  const errors = schemaErrorsOf(failure);
  if (!errors) return messageOf(failure);
  return (
    <>
      The form&apos;s schema rejects this label, so nothing was saved:
      <ul>
        {errors.map((e, i) => (
          <li key={i}>
            <span className="mono">{e.path}</span>: {e.message}
          </li>
        ))}
      </ul>
    </>
  );
}

export function LabelEditor({
  at,
  document,
  onDone,
}: {
  at: { datasetFile: string; caseId: string };
  document: Record<string, unknown>;
  /** The golden file's name once saved, null when cancelled. */
  onDone: (saved: string | null) => void;
}) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [initial] = useState(() => JSON.stringify(document, null, 2));
  const [text, setText] = useState(initial);
  const [badJson, setBadJson] = useState<string | null>(null);
  const dirty = text !== initial;

  // Into the editor on open (CaseDetail gives focus back to its Edit button on close).
  useEffect(() => box.current?.focus(), []);
  // Unsaved changes are confirmed before in-app navigation, Back/Forward or closing the tab.
  useEffect(() => {
    if (!dirty) return;
    return leaveGuards.add(() => !window.confirm(DISCARD_LABEL));
  }, [dirty]);

  const saving = useAction(async (label: Record<string, unknown>) => {
    const { saved } = await api.updateCase(at, label);
    onDone(saved); // closes the editor, removing its guard: nothing is left to lose
  });
  const save = (e: FormEvent) => {
    e.preventDefault();
    const read = readLabel(text);
    setBadJson(read.problem);
    if (read.problem === null) void saving.run(read.label);
    else saving.reset();
  };
  const cancel = () => {
    if (dirty && !window.confirm(DISCARD_LABEL)) return;
    onDone(null);
  };

  const problem = badJson ?? (saving.failure !== null ? objection(saving.failure) : null);
  return (
    <form className={styles["label-editor"]} aria-label="Edit label" onSubmit={save}>
      <label className="label" htmlFor={`${id}-json`}>
        Golden label (JSON)
      </label>
      <textarea
        id={`${id}-json`}
        ref={box}
        className="mono"
        rows={20}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={problem !== null || undefined}
        aria-describedby={`${id}-hint${problem !== null ? ` ${id}-problem` : ""}`}
      />
      <span className="muted small" id={`${id}-hint`}>
        Saved to this case&apos;s golden file, which every dataset with this case uses, once it passes the form&apos;s
        schema. Its gates and description are in the dataset&apos;s YAML file, not edited here.
      </span>
      {problem !== null && (
        <div id={`${id}-problem`}>
          <Alert>{problem}</Alert>
        </div>
      )}
      <div className={styles["label-editor-foot"]}>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <SafeButton type="submit" className="primary" off={saving.pending}>
          {saving.pending ? "Saving" : "Save label"}
        </SafeButton>
      </div>
    </form>
  );
}
