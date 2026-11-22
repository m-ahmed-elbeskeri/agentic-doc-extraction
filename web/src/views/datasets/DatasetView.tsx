/** One dataset: its cases, their pages and labels; edit or delete it. */
import { useRef, useState } from "react";

import { api } from "@/api/client";
import { forgetDataset, queries } from "@/api/queries";
import type { Dataset } from "@/api/types";
import { useApi } from "@/api/useApi";
import { Alert } from "@/components/Alert";
import { Empty, PageLoading, Skeleton } from "@/components/feedback";
import { PageHead } from "@/components/PageHead";
import { Tag } from "@/components/Tag";
import { useAction } from "@/hooks/useAction";
import { useHashParams } from "@/hooks/useAddress";
import { useFolders } from "@/hooks/useFolders";
import { rowPick } from "@/lib/a11y";
import { writeParams } from "@/lib/address";
import { messageOf } from "@/lib/errors";
import { inFolder } from "@/lib/folders";
import { cx, plural } from "@/lib/format";
import { gateWords } from "@/lib/gateWords";
import { caseName } from "@/lib/labels";
import { go, href } from "@/lib/routes";

import { CaseDetail } from "./CaseDetail";
import { ConfirmDelete } from "./ConfirmDelete";
import { DatasetForm } from "./DatasetForm";
import pageStyles from "./datasets.module.css";
import styles from "./DatasetView.module.css";

export function DatasetView({ file }: { file: string }) {
  const folders = useFolders();
  const datasets = useApi(queries.datasets());
  const info = datasets.data?.find((d) => d.file === file) ?? null;
  const loaded = useApi(queries.dataset(file));
  const dataset = loaded.data;
  // A failed delete's message is shown only while the page still shows the dataset object it was
  // tried on. A reload or another action replaces that object, and the stale message disappears.
  const [triedOn, setTriedOn] = useState<Dataset | null>(null);
  const removing = useAction(async () => {
    await api.deleteDataset(file);
    go(href.datasets());
    // Forgotten, not reloaded: the page shows it until the URL change renders, and the server no longer has it.
    forgetDataset(file);
  });
  const actionError = removing.failure !== null && triedOn === dataset ? messageOf(removing.failure) : null;
  // ?edit=1: Edit pushes a history entry, so closing steps back; a form opened by link or reload closes in place.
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
  const wanted = params.get("case");
  const open = dataset
    ? wanted && dataset.cases.some((c) => c.id === wanted)
      ? wanted
      : (dataset.cases[0]?.id ?? null)
    : null;
  // Keyed by case, so one case's labels never show under another's heading.
  const caseDetail = useApi(open ? queries.datasetCase({ datasetFile: file, caseId: open }) : null);
  const detail = caseDetail.data;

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
  if (!dataset) return <PageLoading crumb={back} title="Dataset" error={loaded.error} onRetry={loaded.reload} />;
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
            {/* Not until the list says it is not the default dataset, which cannot be deleted. */}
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
      {/* Each failure on its own: a reload can be tried again, a refused delete only needs reading. */}
      {loaded.error && <Alert onRetry={loaded.reload}>{loaded.error}</Alert>}
      {actionError && (
        <Alert>
          {actionError}{" "}
          <button type="button" className="link" onClick={removing.reset}>
            Dismiss
          </button>
        </Alert>
      )}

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
                      <td className="small">
                        {gate ? gateWords({ ...gate, max_silent_errors: gate.max_silent_errors ?? null }).short : "—"}
                      </td>
                      <td className="small muted">{datasetCase.tags.join(", ")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {dataset.critical_fields.length > 0 && (
          <details className={pageStyles["critical-patterns"]}>
            <summary className="small">Critical fields ({dataset.critical_fields.length} patterns)</summary>
            <div className="mono small muted">{dataset.critical_fields.join("  ")}</div>
          </details>
        )}
      </section>

      {caseDetail.error && <Alert onRetry={caseDetail.reload}>{caseDetail.error}</Alert>}
      {/* A case picked but not loaded: its card waits under its name rather than vanishing. */}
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
