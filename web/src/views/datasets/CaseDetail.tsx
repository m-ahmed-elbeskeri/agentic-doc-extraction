import { useRef, useState } from "react";

import { urls } from "@/api/client";
import { invalidateDatasets } from "@/api/queries";
import type { DatasetCase, DatasetDetail } from "@/api/types";
import { JsonView } from "@/components/domain/JsonView";
import { Alert } from "@/components/ui/Alert";
import { Pager } from "@/components/ui/Pager";
import { flatten } from "@/domain/fields";
import { caseName } from "@/domain/labels";
import { useFocusOnToggle } from "@/hooks/useFocusOnToggle";
import { useImageStatus } from "@/hooks/useImageStatus";
import { useLabels } from "@/hooks/useLabels";
import { cx, fmtValue } from "@/lib/format";

import styles from "./CaseDetail.module.css";
import pageStyles from "./datasets.module.css";
import { notePage } from "./helpers";
import { LabelEditor } from "./LabelEditor";

/** A dataset case's pages beside its notes and golden values, which Edit label corrects; keyed by
 *  case, so each starts on page 1 and never shows another case's editor. */
export function CaseDetail({
  datasetFile,
  current,
  detail,
  initialPage = 1,
}: {
  datasetFile: string;
  current: DatasetCase;
  detail: DatasetDetail;
  initialPage?: number;
}) {
  const [page, onPage] = useState(() => Math.min(Math.max(1, initialPage), Math.max(1, current.pages)));
  const [allNotes, onAllNotes] = useState(false); // notes for every page, not just the one shown
  const { fieldTitle } = useLabels();
  const url = urls.documentPage(current.input, page);
  const image = useImageStatus(url);
  const notes = Object.entries(detail.annotations ?? {});
  const shownNotes = allNotes ? notes : notes.filter(([, a]) => notePage(a.page) === page);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<string | null>(null); // the golden file the last edit wrote
  // Focus back to Edit label when the editor closes (the editor takes it on open).
  const editButton = useRef<HTMLButtonElement>(null);
  const toggleEditor = useFocusOnToggle(editing, setEditing, (now) => (now ? null : editButton.current));
  const openEditor = () => {
    setSaved(null);
    toggleEditor(true);
  };
  const closeEditor = (file: string | null) => {
    if (file !== null) {
      setSaved(file);
      // The case's values and its field counts (in every dataset that has it) load again.
      invalidateDatasets();
    }
    toggleEditor(false);
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>{caseName(current.id)}</h2>
        <span className="muted small">
          <span className="mono">{current.id}</span>, {current.input}
        </span>
      </div>
      <div className={styles["dataset-detail"]}>
        <div>
          <Pager count={current.pages} page={page} onPage={onPage} />
          <img
            key={image.src}
            className={cx(styles["dataset-page"], !image.ready && styles["is-loading"])}
            src={image.src}
            alt={`${current.input}, page ${page}`}
            onLoad={image.onLoad}
            onError={image.onError}
          />
          {image.failed && (
            <Alert className="subtle" onRetry={image.retry}>
              Page {page} could not be loaded.
            </Alert>
          )}
        </div>
        <div>
          {notes.length > 0 && (
            <>
              <div className={cx(styles["between"], "row")}>
                <h3>Labelling notes</h3>
                <label className="check small">
                  <input
                    type="checkbox"
                    aria-label="Show labelling notes for all pages"
                    checked={allNotes}
                    onChange={(e) => onAllNotes(e.target.checked)}
                  />{" "}
                  all pages
                </label>
              </div>
              <div className={styles["annotations"]}>
                {shownNotes.length === 0 && (
                  <div className={cx(styles["annotation"], "muted small")}>No notes for page {page}.</div>
                )}
                {shownNotes.map(([path, a]) => (
                  <button
                    type="button"
                    key={path}
                    className={styles["annotation"]}
                    data-note={path}
                    onClick={() => {
                      const on = notePage(a.page);
                      if (on !== null) onPage(on);
                    }}
                  >
                    <span className={styles["annotation-head"]}>
                      <span>{fieldTitle(path)}</span>
                      <span className="muted small">page {String(a.page ?? "?")}</span>
                    </span>
                    <span className="small">{a.evidence}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          <div className={cx(styles["between"], styles["golden-head"], "row")}>
            <h3>Golden values</h3>
            {!editing && (
              <button type="button" ref={editButton} onClick={openEditor}>
                Edit label
              </button>
            )}
          </div>
          {/* Always there, empty until a save, so the news is announced when it comes. */}
          <div role="status" className="small">
            {saved && !editing && (
              <>
                Saved <span className="mono">{saved}</span>
              </>
            )}
          </div>
          {editing ? (
            <LabelEditor at={{ datasetFile, caseId: current.id }} document={detail.document} onDone={closeEditor} />
          ) : (
            <GoldenValues document={detail.document} fieldTitle={fieldTitle} />
          )}
        </div>
      </div>
    </section>
  );
}

/** The labelled values, field by field, and the document as it is on disk. */
function GoldenValues({
  document,
  fieldTitle,
}: {
  document: Record<string, unknown>;
  fieldTitle: (path: string) => string;
}) {
  return (
    <>
      {/* A scrolling region with nothing focusable inside: focusable, so a keyboard can scroll it. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="table-scroll" role="region" aria-label="Golden values" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th>Field</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {flatten(document)
              .filter(([, v]) => v !== null)
              .map(([path, v]) => (
                <tr key={path}>
                  <td>
                    <div>{fieldTitle(path)}</div>
                    <div className="mono small muted" title={path}>
                      {path}
                    </div>
                  </td>
                  <td className="mono small">{fmtValue(v)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <details className={pageStyles["raw-json"]}>
        <summary className="small">Raw JSON</summary>
        <JsonView value={document} />
      </details>
    </>
  );
}
