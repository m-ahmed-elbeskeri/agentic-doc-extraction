/** Create a dataset (no `initial`) or edit one: name, description, cases and critical fields. */
import type { FormEvent } from "react";
import { useEffect, useMemo, useState } from "react";

import { api } from "@/api/client";
import { invalidateDatasets, queries } from "@/api/queries";
import type { Dataset as DatasetT } from "@/api/types";
import { listOf, useApi } from "@/api/useApi";
import { Alert } from "@/components/Alert";
import { Crumb } from "@/components/Crumb";
import { Skeleton } from "@/components/Feedback";
import { PageHead } from "@/components/PageHead";
import { SafeButton } from "@/components/SafeButton";
import { useAction } from "@/hooks/useAction";
import { useFolders } from "@/hooks/useFolders";
import { messageOf } from "@/lib/errors";
import { cx, plural } from "@/lib/format";
import { leaveGuards } from "@/lib/leaveGuards";
import { toggle } from "@/lib/lists";
import { defaultDataset, inFolder } from "@/lib/lookups";
import { go, href } from "@/lib/routes";

import styles from "./DatasetForm.module.css";
import { DISCARD, orderedCases, sameCases, slug } from "./helpers";

export function DatasetForm({ initial: given, onDone }: { initial?: DatasetT; onDone?: (saved: boolean) => void }) {
  // As the form opened on it: a reload while editing changes neither the fields nor what counts as a change.
  const [initial] = useState(() => given);
  const folders = useFolders();
  const { data: pool, error: poolError } = useApi(queries.casePool());
  // A new dataset's critical fields start as the default dataset's; either load can fail, and the form says so.
  const list = useApi(initial ? null : queries.datasets());
  const defaultFile = defaultDataset(listOf(list));
  const loadedDefaults = useApi(defaultFile ? queries.dataset(defaultFile) : null);
  const defaults = loadedDefaults.data;
  const defaultsError = defaults ? null : (list.error ?? loadedDefaults.error);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [typed, setTyped] = useState<string | null>(initial ? initial.critical_fields.join("\n") : null);
  const critical = typed ?? defaults?.critical_fields.join("\n") ?? null;
  const initialCases = useMemo(() => initial?.cases.map((c) => c.id) ?? [], [initial]);
  const [cases, setCases] = useState<string[]>(initialCases);

  const chosen = useMemo(() => (pool ?? []).filter((c) => cases.includes(c.id)), [pool, cases]);
  // Sent with the name, so the server writes exactly the file previewed rather than deriving its own.
  const file = initial ? initial.file : `${slug(name) || "new-dataset"}.yaml`;
  // Unsaved changes need confirming on Cancel, in-app navigation, Back/Forward or tab close (leaveGuards).
  const dirty =
    name !== (initial?.name ?? "") ||
    description !== (initial?.description ?? "") ||
    (typed !== null && typed !== (initial ?? defaults)?.critical_fields.join("\n")) ||
    !sameCases(cases, initialCases);
  useEffect(() => {
    if (!dirty) return;
    return leaveGuards.add(() => !window.confirm(DISCARD.dataset));
  }, [dirty]);
  const cancel = () => {
    if (dirty && !window.confirm(DISCARD.dataset)) return;
    leaveGuards.allowNext();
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
      cases: orderedCases(
        cases,
        initialCases,
        (pool ?? []).map((c) => c.id),
      ),
    };
    const saved = initial ? await api.editDataset(initial.file, body) : await api.createDataset({ ...body, file });
    invalidateDatasets(); // every list and page showing datasets loads them again
    leaveGuards.allowNext();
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
      <Crumb
        href={initial ? href.dataset(initial.file) : href.datasets()}
        onClick={(e) => {
          e.preventDefault();
          cancel();
        }}
      >
        {initial ? initial.name : "All datasets"}
      </Crumb>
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
          {defaultsError && typed === null && (
            <span className="small tone-bad">
              The default dataset&apos;s critical fields could not be loaded ({defaultsError}), so this box starts
              empty. Left empty, the server fills in its own.
            </span>
          )}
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
