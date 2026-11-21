/** One case of a dataset: its pages beside its labelling notes and golden values. */
import { useState } from "react";

import { api } from "../../api/client";
import type { DatasetCase, DatasetDetail } from "../../api/types";
import { Alert } from "../../components/Alert";
import { JsonView } from "../../components/JsonView";
import { Pager } from "../../components/Pager";
import { useImageStatus } from "../../hooks/useImageStatus";
import { useLabels } from "../../hooks/useLabels";
import { cx, flatten, fmtValue } from "../../lib/format";
import { caseName } from "../../lib/labels";
import styles from "./CaseDetail.module.css";
import shared from "./datasets.module.css";

/** The page a labelling note is about: the annotations file may write it as a number or as text
 *  ("2"); anything else ("2-3", none) is on no one page. */
export const notePage = (page: number | string | undefined): number | null => {
  if (typeof page === "number") return Number.isInteger(page) ? page : null;
  return typeof page === "string" && /^\s*\d+\s*$/.test(page) ? Number(page) : null;
};

/** One case, rendered afresh for each case (DatasetView keys it by the case): the page shown and
 *  whether every page's notes are listed belong to the case, so another starts on its page 1. */
export function CaseDetail({
  current,
  detail,
  initialPage = 1,
}: {
  current: DatasetCase;
  detail: DatasetDetail;
  initialPage?: number;
}) {
  const [page, onPage] = useState(() => Math.min(Math.max(1, initialPage), Math.max(1, current.pages)));
  const [allNotes, onAllNotes] = useState(false); // notes for every page, not just the one shown
  const { fieldTitle } = useLabels();
  const url = api.documentPage(current.input, page);
  const image = useImageStatus(url);
  const notes = Object.entries(detail.annotations ?? {});
  const shownNotes = allNotes ? notes : notes.filter(([, a]) => notePage(a.page) === page);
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
            key={url}
            className={cx(styles["dataset-page"], !image.ready && styles["is-loading"])}
            src={url}
            alt={`${current.input}, page ${page}`}
            onLoad={image.onLoad}
            onError={image.onError}
          />
          {image.failed && <Alert className="subtle">Page {page} could not be loaded.</Alert>}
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
          <h3>Golden values</h3>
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
                {flatten(detail.document)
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
          <details className={shared["raw-json"]}>
            <summary className="small">Raw JSON</summary>
            <JsonView value={detail.document} />
          </details>
        </div>
      </div>
    </section>
  );
}
