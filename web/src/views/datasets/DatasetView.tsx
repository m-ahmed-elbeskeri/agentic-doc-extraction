/** One dataset: its cases, their pages and labels; edit or delete it. */
import { useState } from "react";

import { api } from "@/api/client";
import { forgetDataset, queries } from "@/api/queries";
import type { Dataset } from "@/api/types";
import { useApi } from "@/api/useApi";
import { Alert } from "@/components/ui/Alert";
import { Crumb } from "@/components/ui/Crumb";
import { PageLoading, Skeleton } from "@/components/ui/Feedback";
import { PageHead } from "@/components/ui/PageHead";
import { Tag } from "@/components/ui/Tag";
import { caseName } from "@/domain/labels";
import { inFolder } from "@/domain/metaLookups";
import { useAction } from "@/hooks/useAction";
import { useHashParams } from "@/hooks/useAddress";
import { useFolders } from "@/hooks/useFolders";
import { writeParams } from "@/lib/address";
import { messageOf } from "@/lib/errors";
import { plural } from "@/lib/format";
import { leaveGuards } from "@/lib/leaveGuards";
import { go, href } from "@/lib/routes";

import { CaseDetail } from "./CaseDetail";
import { CasesTable } from "./CasesTable";
import { ConfirmDelete } from "./ConfirmDelete";
import { DatasetForm } from "./DatasetForm";
import styles from "./DatasetView.module.css";
import { useEditParam } from "./useEditParam";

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
    // Already confirmed: a label being edited has nothing left to save to, so its guard is not asked.
    leaveGuards.allowNext();
    go(href.datasets());
    // Forgotten, not reloaded: the page shows it until the URL change renders, and the server no longer has it.
    forgetDataset(file);
  });
  const actionError = removing.failure !== null && triedOn === dataset ? messageOf(removing.failure) : null;
  const { editing, openEditor, closeEditor } = useEditParam();
  const params = useHashParams();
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
    if ((await removing.run()) === "failed") setConfirmDelete(false); // the page says why
  };
  // Picking another case or opening the form replaces the case shown, and a label being edited
  // with it: its leave guard is asked first, as a link would ask it.
  const edit = () => {
    if (!leaveGuards.mayLeave()) return;
    removing.reset();
    openEditor();
  };

  const back = <Crumb href={href.datasets()}>All datasets</Crumb>;
  if (!dataset) return <PageLoading crumb={back} title="Dataset" error={loaded.error} onRetry={loaded.reload} />;
  // A save invalidates the datasets (DatasetForm), so this page loads the edited one again.
  if (editing) return <DatasetForm initial={dataset} onDone={closeEditor} />;

  const current = dataset.cases.find((c) => c.id === open);
  const choose = (id: string) => {
    if (id === open || leaveGuards.mayLeave()) writeParams({ case: id });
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
        <div className="page-facts">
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
      {/* The list says whether this is the default dataset; without it, Delete and the tag stay hidden, so say why. */}
      {datasets.error && !datasets.data && (
        <Alert soft onRetry={datasets.reload}>
          Could not load the list of datasets ({datasets.error}), so whether this is the default dataset is not known:
          Delete stays hidden until it is.
        </Alert>
      )}
      {actionError && (
        <Alert>
          {actionError}{" "}
          <button type="button" className="link" onClick={removing.reset}>
            Dismiss
          </button>
        </Alert>
      )}

      <CasesTable cases={dataset.cases} criticalFields={dataset.critical_fields} open={open} onPick={choose} />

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
      {detail && current && <CaseDetail datasetFile={file} current={current} detail={detail} key={current.id} />}
    </div>
  );
}
