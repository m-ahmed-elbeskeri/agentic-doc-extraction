/** Save the Playground's result as a new labelled case in a dataset (POST /api/dataset): the
 *  document as extracted becomes the case's golden label, to be checked and corrected later. */
import type { FormEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { api, ApiError } from "@/api/client";
import { invalidateDatasets, queries } from "@/api/queries";
import type { ExtractResponse, NewCaseResult, ValidationError } from "@/api/types";
import { listOf, useApi } from "@/api/useApi";
import { Alert } from "@/components/Alert";
import { SafeButton } from "@/components/SafeButton";
import { useAction } from "@/hooks/useAction";
import { useFolders } from "@/hooks/useFolders";
import { inFolder } from "@/lib/folders";
import { messageOf } from "@/lib/format";
import { defaultDataset } from "@/lib/lookups";
import { href } from "@/lib/routes";
import { slugify } from "@/lib/slugify";
import { usePlaygroundStore } from "@/session/playgroundStore";

import styles from "./SaveCase.module.css";

/** A case id suggested from a file name: "Donor Form 2.pdf" -> "donor-form-2". */
export const suggestCaseId = (filename: string): string => slugify(filename.replace(/\.pdf$/i, ""), 64);

/** The 422's detail: the form's validation report for the document. */
const schemaErrors = (detail: unknown): ValidationError[] | null => {
  const errors = (detail as { errors?: unknown } | null)?.errors;
  return Array.isArray(errors) ? (errors as ValidationError[]) : null;
};

/** Why the server would not save the case, in its own words (400 a bad id, 404 an expired run,
 *  409 an id already taken), or the schema errors it found (422). */
export function objection(failure: unknown): ReactNode {
  const errors = failure instanceof ApiError && failure.status === 422 ? schemaErrors(failure.detail) : null;
  if (!errors) return messageOf(failure);
  return (
    <>
      The form&apos;s schema rejects this document, so it cannot be a label:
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

export function SaveCase({ result }: { result: ExtractResponse }) {
  const folders = useFolders();
  const loaded = useApi(queries.datasets());
  const datasets = listOf(loaded);
  const formId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLSelectElement>(null);
  // The form as it was left, kept in the store so a visit to another page loses nothing.
  const store = usePlaygroundStore();
  const [kept] = useState(() => store.caseForm(result.run_id));
  const [open, setOpen] = useState(kept?.open ?? false);
  // Focus follows the disclosure: into the form when it opens, back to its button when it
  // closes (it is not moved on the first render, before anything was pressed).
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    (open ? firstField.current : toggle.current)?.focus();
  }, [open]);
  const show = (next: boolean) => {
    moved.current = true;
    setOpen(next);
  };
  const [picked, setPicked] = useState<string | null>(kept?.picked ?? null);
  const [caseId, setCaseId] = useState(() => kept?.caseId ?? suggestCaseId(result.filename));
  const [description, setDescription] = useState(kept?.description ?? "");
  const [saved, setSaved] = useState<NewCaseResult | null>(kept?.saved ?? null);
  useEffect(
    () => store.keepCaseForm(result.run_id, { open, picked, caseId, description, saved }),
    [store, result.run_id, open, picked, caseId, description, saved],
  );
  const dataset = picked ?? defaultDataset(datasets);

  const saving = useAction(async (into: string) => {
    const body = {
      document: result.document,
      dataset_file: into,
      case_id: caseId.trim(),
      description: description.trim(),
    };
    setSaved(await api.addCase({ ...body, run_id: result.run_id }));
    invalidateDatasets();
    show(false);
  });
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (dataset) void saving.run(dataset);
  };

  return (
    <div className={styles["save-case"]}>
      <button ref={toggle} type="button" aria-expanded={open} aria-controls={formId} onClick={() => show(!open)}>
        Save as a labelled case
      </button>
      {saved && !open && (
        <div role="status">
          Saved <b className="mono">{saved.case_id}</b> to <span className="mono">{saved.dataset_file}</span>, with its
          label in <span className="mono">{saved.golden}</span>. That label is this run&apos;s output as it stands:
          check it against the pages, and correct the golden file where the extraction was wrong, before scoring against
          it. <a href={href.dataset(saved.dataset_file, saved.case_id)}>Open the case in Datasets</a>
        </div>
      )}
      <form id={formId} hidden={!open} aria-label="Save as a labelled case" onSubmit={save}>
        <p className="small">
          Adds this PDF to a dataset as a new case. Its label is <b>this extraction&apos;s output as it stands</b>,
          mistakes included, so check it and correct the golden file in Datasets before trusting scores against it.
        </p>
        {!result.validation.valid && (
          <p className="small hint-text">
            This result fails the form&apos;s schema, and the server only keeps a label that passes it.
          </p>
        )}
        <div className="form-grid">
          <label className="stack-field">
            <span className="label">Dataset</span>
            <select ref={firstField} value={dataset ?? ""} onChange={(e) => setPicked(e.target.value)}>
              {datasets === null && <option value="">Loading datasets</option>}
              {datasets?.map((d) => (
                <option key={d.file} value={d.file}>
                  {d.name} ({inFolder(folders.suite_dir, d.file)})
                </option>
              ))}
            </select>
            {loaded.error && <span className="small tone-bad">Could not load the datasets: {loaded.error}</span>}
          </label>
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
        {saving.failure !== null && <Alert>{objection(saving.failure)}</Alert>}
        <div className={styles["save-case-foot"]}>
          <button type="button" onClick={() => show(false)}>
            Cancel
          </button>
          <SafeButton type="submit" className="primary" off={saving.pending || !dataset}>
            {saving.pending ? "Saving" : "Save case"}
          </SafeButton>
        </div>
      </form>
    </div>
  );
}
