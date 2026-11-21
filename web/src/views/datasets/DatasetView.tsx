/** One dataset: its cases, their pages and labels; edit or delete it. */
import { useRef, useState } from "react";

import { api } from "../../api/client";
import { forgetDataset, queries } from "../../api/queries";
import type { Dataset } from "../../api/types";
import { useApi } from "../../api/useApi";
import { Alert } from "../../components/Alert";
import { Empty, PageLoading, Skeleton } from "../../components/feedback";
import { PageHead } from "../../components/PageHead";
import { Tag } from "../../components/Tag";
import { useAction } from "../../hooks/useAction";
import { useHashParams } from "../../hooks/useAddress";
import { useFolders } from "../../hooks/useFolders";
import { rowPick } from "../../lib/a11y";
import { writeParams } from "../../lib/address";
import { inFolder } from "../../lib/folders";
import { cx, messageOf, pct, plural } from "../../lib/format";
import { caseName } from "../../lib/labels";
import { go, href } from "../../lib/routes";
import { CaseDetail } from "./CaseDetail";
import { ConfirmDelete } from "./ConfirmDelete";
import { DatasetForm } from "./DatasetForm";
import shared from "./datasets.module.css";
import styles from "./DatasetView.module.css";

export function DatasetView({ file }: { file: string }) {
  const folders = useFolders();
  const datasets = useApi(queries.datasets());
  const info = datasets.data?.find((d) => d.file === file) ?? null;
  const loaded = useApi(queries.dataset(file));
  const dataset = loaded.data;
  // Deleting it. Why it failed is shown against the data it was tried on: the next action
  // clears it, and so does a reload that brings new data.
  const [triedOn, setTriedOn] = useState<Dataset | null>(null);
  const removing = useAction(async () => {
    await api.deleteDataset(file);
    go(href.datasets());
    // Its own keys are forgotten, not reloaded: the page still shows it until the URL change
    // renders, and a reload now would ask the server for a dataset it no longer has.
    forgetDataset(file);
  });
  const actionError = removing.failure !== null && triedOn === dataset ? messageOf(removing.failure) : null;
  // Editing is in the URL (?edit=1): a reload or a link opens the form, Back closes it. Edit
  // adds a history entry, so closing the form it opened steps back off it (rather than adding a
  // second entry for the same page); a form opened by a link or a reload is closed in place.
  const params = useHashParams();
  const editing = params.get("edit") === "1";
  const pushedEdit = useRef(false);
  const openEditor = () => {
    pushedEdit.current = true;
    writeParams({ edit: "1" }, true);
  };
  const closeEditor = () => {
    if (pushedEdit.current) history.back();
    else writeParams({ edit: null });
    pushedEdit.current = false;
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The case picked, in the URL (?case=), so a link can open the dataset on one case.
  const wanted = params.get("case");
  const open = dataset
    ? wanted && dataset.cases.some((c) => c.id === wanted)
      ? wanted
      : (dataset.cases[0]?.id ?? null)
    : null;
  // Keyed by case, so one case's labels never show under another's heading.
  const caseDetail = useApi(open ? queries.datasetCase(file, open) : null);
  const detail = caseDetail.data;
  const error = actionError ?? loaded.error ?? caseDetail.error;

  const remove = async () => {
    setTriedOn(dataset);
    if (!(await removing.run())) setConfirmDelete(false); // failed: the page says why
  };
  const edit = () => {
    removing.reset();
    openEditor();
  };

  const back = (
    <a href={href.datasets()} className="crumb">
      ← All datasets
    </a>
  );
  if (!dataset) return <PageLoading crumb={back} title="Dataset" error={error} onRetry={loaded.reload} />;
  // A save invalidates the datasets (DatasetForm), so this page loads the edited one again.
  if (editing) return <DatasetForm initial={dataset} onDone={closeEditor} />;

  const current = dataset.cases.find((c) => c.id === open);
  const choose = (id: string) => {
    writeParams({ case: id });
  };
  const totalFields = dataset.cases.reduce((n, c) => n + c.fields, 0);

  return (
    <div className="view">
      {back}
      <PageHead
        title={dataset.name}
        tag={info?.default ? <Tag>default</Tag> : undefined}
        intro={dataset.description || undefined}
        actions={
          <div className="row gap">
            <a className="button" href={href.evaluate(file)}>
              Evaluate on it
            </a>
            <button type="button" onClick={edit}>
              Edit
            </button>
            {/* Only once the list says it is not the default dataset, which cannot be deleted. */}
            {info && !info.default && (
              <button
                type="button"
                className={styles["danger-outline"]}
                onClick={() => {
                  removing.reset();
                  setConfirmDelete(true);
                }}
              >
                Delete
              </button>
            )}
          </div>
        }
      >
        <div className="run-facts">
          <span className="mono">{inFolder(folders.suite_dir, file)}</span>
          <span>{plural(dataset.cases.length, "case")}</span>
          {info && <span>{plural(info.pages, "page")}</span>}
          <span>{plural(totalFields, "labelled field")}</span>
          <span>{plural(dataset.critical_fields.length, "critical-field pattern")}</span>
        </div>
      </PageHead>
      {confirmDelete && (
        <ConfirmDelete
          label="Delete this dataset?"
          confirm="Delete dataset"
          busy={removing.pending}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmDelete(false)}
        >
          Delete <b>{dataset.name}</b>? This removes <span className="mono">{inFolder(folders.suite_dir, file)}</span>.
          The cases&apos; PDFs and golden labels stay, since other datasets may use them. This can&apos;t be undone from
          the app.
        </ConfirmDelete>
      )}
      {error && <Alert>{error}</Alert>}

      <section className="card">
        <div className="card-head">
          <h2>Cases</h2>
          <span className="muted small">Pick one to see its pages and labels</span>
        </div>
        {dataset.cases.length === 0 ? (
          <Empty title="No cases yet">Edit the dataset to add cases.</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Description</th>
                  <th className="num">Pages</th>
                  <th className="num">Fields</th>
                  <th>Offline gate</th>
                  <th>Tags</th>
                </tr>
              </thead>
              <tbody>
                {dataset.cases.map((datasetCase) => {
                  const gate = datasetCase.thresholds.rules;
                  return (
                    <tr
                      key={datasetCase.id}
                      className={cx("clickable", open === datasetCase.id && "is-selected")}
                      aria-current={open === datasetCase.id ? "true" : undefined}
                      onClick={rowPick(() => choose(datasetCase.id))}
                    >
                      <td className="mono small">
                        <button type="button" className="row-pick" onClick={() => choose(datasetCase.id)}>
                          {datasetCase.id}
                        </button>
                      </td>
                      <td className="small">{datasetCase.description}</td>
                      <td className="num">{datasetCase.pages}</td>
                      <td className="num">{datasetCase.fields}</td>
                      <td className="small">{gate ? `F1 at least ${pct(gate.min_f1, 0)}` : "—"}</td>
                      <td className="small muted">{datasetCase.tags.join(", ")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {dataset.critical_fields.length > 0 && (
          <details className={shared["critical-patterns"]}>
            <summary className="small">Critical fields ({dataset.critical_fields.length} patterns)</summary>
            <div className="mono small muted">{dataset.critical_fields.join("  ")}</div>
          </details>
        )}
      </section>

      {/* A case picked but not loaded yet: its card waits under its name, rather than going away. */}
      {current && !detail && caseDetail.loading && (
        <section className="card" aria-busy="true">
          <div className="card-head">
            <h2>{caseName(current.id)}</h2>
          </div>
          <Skeleton rows={6} />
        </section>
      )}
      {detail && current && <CaseDetail current={current} detail={detail} key={current.id} />}
    </div>
  );
}
