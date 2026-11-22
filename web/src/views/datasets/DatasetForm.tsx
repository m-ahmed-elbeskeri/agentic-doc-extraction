/** Create a dataset (no `initial`) or edit one: name, description, cases and critical fields. */
import type { FormEvent } from "react";
import { useEffect, useMemo, useState } from "react";

import { api } from "@/api/client";
import { invalidateDatasets, queries } from "@/api/queries";
import type { Dataset as DatasetT } from "@/api/types";
import { listOf, useApi } from "@/api/useApi";
import { Alert } from "@/components/Alert";
import { Skeleton } from "@/components/feedback";
import { PageHead } from "@/components/PageHead";
import { SafeButton } from "@/components/SafeButton";
import { useAction } from "@/hooks/useAction";
import { useFolders } from "@/hooks/useFolders";
import { allowLeaving, guardLeaving } from "@/lib/address";
import { messageOf } from "@/lib/errors";
import { inFolder } from "@/lib/folders";
import { cx, plural } from "@/lib/format";
import { toggle } from "@/lib/lists";
import { defaultDataset } from "@/lib/lookups";
import { go, href } from "@/lib/routes";
import { slugify } from "@/lib/slugify";

import styles from "./DatasetForm.module.css";

/** File-name stem: the server keeps a name only if ≤48 letters, digits and inner "-" (routes/datasets.py). */
export const slug = (name: string) => slugify(name, 48);

export function DatasetForm({ initial, onDone }: { initial?: DatasetT; onDone?: (saved: boolean) => void }) {
  const folders = useFolders();
  const { data: pool, error: poolError } = useApi(queries.casePool());
  const defaultFile = defaultDataset(listOf(useApi(initial ? null : queries.datasets())));
  const defaults = useApi(defaultFile ? queries.dataset(defaultFile) : null).data;
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [typed, setTyped] = useState<string | null>(initial ? initial.critical_fields.join("\n") : null);
  const critical = typed ?? defaults?.critical_fields.join("\n") ?? null;
  const [cases, setCases] = useState<string[]>(initial?.cases.map((c) => c.id) ?? []);

  const chosen = useMemo(() => (pool ?? []).filter((c) => cases.includes(c.id)), [pool, cases]);
  // Sent with the name, so the server writes exactly the file previewed rather than deriving its own.
  const file = initial ? initial.file : `${slug(name) || "new-dataset"}.yaml`;
  // Unsaved changes need confirming on Cancel, in-app navigation, Back/Forward or tab close (guardLeaving).
  const dirty =
    name !== (initial?.name ?? "") ||
    description !== (initial?.description ?? "") ||
    (typed !== null && typed !== (initial ?? defaults)?.critical_fields.join("\n")) ||
    cases.join() !== (initial?.cases.map((c) => c.id).join() ?? "");
  useEffect(() => {
    if (!dirty) return;
    return guardLeaving(() => !window.confirm("Discard your changes to this dataset?"));
  }, [dirty]);
  const cancel = () => {
    if (dirty && !window.confirm("Discard your changes to this dataset?")) return;
    allowLeaving();
    if (onDone) onDone(false);
    else go(href.datasets());
  };

  const saving = useAction(async () => {
    if (!name.trim()) throw new Error("Give the dataset a name.");
    // Left out until the default's patterns load (or if they fail), so the server uses its own; [] means none.
    const patterns = critical
      ?.split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const body = {
      name: name.trim(),
      description: description.trim(),
      ...(patterns ? { critical_fields: patterns } : {}),
      cases,
    };
    const saved = initial ? await api.editDataset(initial.file, body) : await api.createDataset({ ...body, file });
    invalidateDatasets(); // every list and page showing datasets loads them again
    allowLeaving();
    if (onDone) onDone(true);
    else go(href.dataset(saved.file));
  });
  // Enter while saving does nothing more: the save is under way.
  const save = (e: FormEvent) => {
    e.preventDefault();
    void saving.run();
  };

  return (
    <div className="view">
      <a
        href={initial ? href.dataset(initial.file) : href.datasets()}
        className="crumb"
        onClick={(e) => {
          e.preventDefault();
          cancel();
        }}
      >
        ← {initial ? initial.name : "All datasets"}
      </a>
      <PageHead
        title={initial ? `Edit ${initial.name}` : "New dataset"}
        intro={
          initial
            ? "Changes are written to the suite file; its comments are kept."
            : "A dataset is a list of labelled cases plus the fields that count as critical."
        }
      />
      <form className={cx(styles["dataset-form"], "card")} onSubmit={save}>
        <div className="form-grid">
          <label className="stack-field">
            <span className="label">Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Scanned forms only"
              required
            />
            <span className="muted small">
              Saved as <span className="mono">{inFolder(folders.suite_dir, file)}</span>
            </span>
          </label>
          <label className="stack-field">
            <span className="label">Description</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What it's for"
            />
          </label>
        </div>

        <fieldset className="stack-field">
          <legend className="label">
            Cases{" "}
            <span className="muted">
              {chosen.length} chosen,{" "}
              {plural(
                chosen.reduce((n, c) => n + c.pages, 0),
                "page",
              )}
            </span>
          </legend>
          {poolError ? (
            <Alert>Could not load the labelled cases: {poolError}</Alert>
          ) : pool === null ? (
            <Skeleton rows={1} />
          ) : pool.length === 0 ? (
            <span className="muted small">
              No labelled cases yet. Save one from the Playground (its Ground truth tab).
            </span>
          ) : (
            <div className={styles["case-picks"]}>
              {pool.map((c) => (
                <label key={c.id} className={cx(styles["case-pick"], cases.includes(c.id) && styles["is-on"])}>
                  <input
                    type="checkbox"
                    aria-label={`Include ${c.id}`}
                    checked={cases.includes(c.id)}
                    onChange={() => setCases((ids) => toggle(ids, c.id))}
                  />
                  <span className={styles["case-pick-body"]}>
                    <span className="mono">{c.id}</span>
                    <span className="muted small">{c.description || c.input}</span>
                    <span className="faint small">
                      {plural(c.pages, "page")}, {plural(c.fields, "field")} · in {c.datasets.join(", ")}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <label className="stack-field">
          <span className="label">Critical fields</span>
          <textarea
            rows={6}
            className="mono"
            value={critical ?? ""}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={"*.surname\nnominated_bank_account.*"}
          />
          <span className="muted small">
            One pattern per line over field paths; <span className="mono">*</span> matches within one part of a path.
            Critical-field accuracy is scored over these.
          </span>
        </label>

        {saving.failure !== null && <Alert>{messageOf(saving.failure)}</Alert>}
        <div className={cx(styles["form-foot"], "setup-foot")}>
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <SafeButton type="submit" className="primary" off={saving.pending}>
            {saving.pending ? "Saving" : initial ? "Save changes" : "Create dataset"}
          </SafeButton>
        </div>
      </form>
    </div>
  );
}
