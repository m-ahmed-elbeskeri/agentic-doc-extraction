/** Saves the result as a dataset case whose golden label is the extraction, to correct later. */
import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { api } from "@/api/client";
import { invalidateDatasets, queries } from "@/api/queries";
import type { ExtractResponse } from "@/api/types";
import { listOf, useApi } from "@/api/useApi";
import { SchemaErrors } from "@/components/domain/SchemaErrors";
import { Alert } from "@/components/ui/Alert";
import { AriaDisabledButton } from "@/components/ui/AriaDisabledButton";
import { LiveNote } from "@/components/ui/LiveNote";
import { inFolder } from "@/domain/metaLookups";
import { useFocusOnToggle } from "@/hooks/useFocusOnToggle";
import { useFolders } from "@/hooks/useFolders";
import { href } from "@/lib/routes";
import { usePlaygroundStore } from "@/session/playgroundStore";

import { APP_CASES, suggestCaseId } from "./newCase";
import styles from "./SaveCase.module.css";

export function SaveCase({ result }: { result: ExtractResponse }) {
  const folders = useFolders();
  const loaded = useApi(queries.datasets());
  const datasets = listOf(loaded);
  const formId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLSelectElement>(null);
  // Kept in the store so visiting another page loses nothing.
  const store = usePlaygroundStore();
  const [kept] = useState(() => store.caseForm(result.run_id));
  const [open, setOpen] = useState(kept?.open ?? false);
  // Focus follows the disclosure: into the form on open, back to its button on close.
  const show = useFocusOnToggle(open, setOpen, (now) => (now ? firstField.current : toggle.current));
  const [picked, setPicked] = useState<string | null>(kept?.picked ?? null);
  const [caseId, setCaseId] = useState(() => kept?.caseId ?? suggestCaseId(result.filename));
  const [description, setDescription] = useState(kept?.description ?? "");
  useEffect(
    () => store.keepCaseForm(result.run_id, { open, picked, caseId, description }),
    [store, result.run_id, open, picked, caseId, description],
  );
  // The save's progress lives in the store: a save started before the page was left ends here.
  const caseSave = useSyncExternalStore(store.subscribeCaseSave, () => store.caseSave(result.run_id));
  const { saved } = caseSave;
  // A save that ended while this form was open (perhaps a save started before a remount) closes it.
  const [savedSeen, setSavedSeen] = useState(saved);
  if (saved !== savedSeen) {
    setSavedSeen(saved);
    if (saved) setOpen(false);
  }
  const dataset = picked ?? APP_CASES;
  const appCasesListed = datasets?.some((d) => d.file === APP_CASES) ?? false;

  // The save's progress, outcome and refusal all go to the store, so a form shown again after the page
  // was left mid-save shows how it ended.
  const saveInto = async (into: string) => {
    const runId = result.run_id;
    store.setCaseSave(runId, { pending: true, saved: null, failure: null });
    try {
      const done = await api.addCase({
        document: result.document,
        dataset_file: into,
        case_id: caseId.trim(),
        description: description.trim(),
        run_id: runId,
      });
      store.setCaseSave(runId, { pending: false, saved: done, failure: null });
      invalidateDatasets();
      show(false);
    } catch (e) {
      store.setCaseSave(runId, { pending: false, saved: null, failure: e });
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!caseSave.pending) void saveInto(dataset);
  };

  return (
    <div className={styles["save-case"]}>
      <button ref={toggle} type="button" aria-expanded={open} aria-controls={formId} onClick={() => show(!open)}>
        Save as a labelled case
      </button>
      <LiveNote show={Boolean(saved) && !open} tone="plain" as="div">
        {saved && (
          <>
            Saved <b className="mono">{saved.case_id}</b> to <span className="mono">{saved.dataset_file}</span>, with
            its label in <span className="mono">{saved.golden}</span>. That label is this run&apos;s output as it
            stands: check it against the pages, and correct it with Edit label in Datasets, before scoring against it.{" "}
            <a href={href.dataset(saved.dataset_file, saved.case_id)}>Open the case in Datasets</a>
          </>
        )}
      </LiveNote>
      <form id={formId} hidden={!open} aria-label="Save as a labelled case" onSubmit={save}>
        <p className="small">
          Adds this PDF to a dataset as a new case. Its label is <b>this extraction&apos;s output as it stands</b>,
          mistakes included, so check it and correct it in Datasets (Edit label) before trusting scores against it.
        </p>
        {!result.validation.valid && (
          <p className="small hint-text">
            This result fails the form&apos;s schema, and the server only keeps a label that passes it.
          </p>
        )}
        <div className="form-grid">
          <div className="stack-field">
            <label className="label" htmlFor={`${formId}-dataset`}>
              Dataset
            </label>
            <select
              id={`${formId}-dataset`}
              ref={firstField}
              value={dataset}
              onChange={(e) => setPicked(e.target.value)}
              aria-describedby={dataset === APP_CASES ? `${formId}-ungated` : undefined}
            >
              {!appCasesListed && (
                <option value={APP_CASES}>Saved from the app ({APP_CASES}, made on the first save)</option>
              )}
              {datasets?.map((d) => (
                <option key={d.file} value={d.file}>
                  {d.name} ({inFolder(folders.suite_dir, d.file)})
                </option>
              ))}
            </select>
            {dataset === APP_CASES && (
              <span className="muted small" id={`${formId}-ungated`}>
                Not gated. Gates are set on disk, not in the app: once the label is checked, add a{" "}
                <span className="mono">thresholds</span> entry to this case in{" "}
                <span className="mono">{inFolder(folders.suite_dir, APP_CASES)}</span>, or move it to a gated dataset.
              </span>
            )}
            {loaded.error && <span className="small tone-bad">Could not load the datasets: {loaded.error}</span>}
          </div>
          <label className="stack-field">
            <span className="label">Case id</span>
            <input type="text" className="mono" value={caseId} onChange={(e) => setCaseId(e.target.value)} required />
            <span className="muted small">2 to 64 characters: a-z, 0-9 and &apos;-&apos;.</span>
          </label>
          <label className="stack-field">
            <span className="label">Description</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this case covers"
            />
          </label>
        </div>
        {/* The server's refusal (400 bad id, 404 expired run, 409 id taken) or its 422 schema errors. */}
        {caseSave.failure !== null && (
          <Alert>
            <SchemaErrors
              failure={caseSave.failure}
              lead="The form's schema rejects this document, so it cannot be a label:"
            />
          </Alert>
        )}
        <div className={styles["save-case-foot"]}>
          <button type="button" onClick={() => show(false)}>
            Cancel
          </button>
          <AriaDisabledButton type="submit" className="primary" inactive={caseSave.pending}>
            {caseSave.pending ? "Saving" : "Save case"}
          </AriaDisabledButton>
        </div>
      </form>
    </div>
  );
}
