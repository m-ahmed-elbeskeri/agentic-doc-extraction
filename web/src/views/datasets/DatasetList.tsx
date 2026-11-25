/** Every dataset with its counts; a row opens it. */
import { queries } from "@/api/queries";
import { useApi } from "@/api/useApi";
import { Alert } from "@/components/ui/Alert";
import { ExpandText } from "@/components/ui/ExpandText";
import { Empty, Skeleton } from "@/components/ui/Feedback";
import { PageHead } from "@/components/ui/PageHead";
import { Tag } from "@/components/ui/Tag";
import { inFolder } from "@/domain/metaLookups";
import { useFolders } from "@/hooks/useFolders";
import { rowPick } from "@/lib/a11y";
import { cx, fmtDate } from "@/lib/format";
import { go, href } from "@/lib/routes";

import styles from "./DatasetList.module.css";

export function DatasetList() {
  const folders = useFolders();
  const loaded = useApi(queries.datasets());
  const list = loaded.data;
  const error = loaded.error;
  // A failed list shows the alert alone: neither a skeleton for good nor a "No datasets" that is not so.
  const failed = error !== null && list === null;

  return (
    <div className="view">
      <PageHead
        title="Datasets"
        intro={`Hand-labelled cases that evaluations are scored against. Each dataset is a suite file in ${folders.suite_dir}/.`}
        actions={
          <a className="button primary-link" href={href.newDataset()}>
            New dataset
          </a>
        }
      />
      {error && <Alert onRetry={loaded.reload}>{error}</Alert>}
      {!failed && (
        <section className="card">
          {list === null ? (
            <Skeleton rows={2} />
          ) : list.length === 0 ? (
            <Empty title="No datasets">Create one from the cases already labelled.</Empty>
          ) : (
            <div className="table-scroll">
              <table className={cx(styles["datasets-table"], "table")}>
                <thead>
                  <tr>
                    <th>Dataset</th>
                    <th>Description</th>
                    <th className="num">Cases</th>
                    <th className="num">Pages</th>
                    <th className="num">Labelled fields</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => (
                    <tr key={d.file} className="clickable" onClick={rowPick(() => go(href.dataset(d.file)))}>
                      <td className={styles["ds-name"]}>
                        <a href={href.dataset(d.file)}>{d.name}</a>
                        {d.default && (
                          <>
                            {" "}
                            <Tag>default</Tag>
                          </>
                        )}{" "}
                        <ExpandText className="mono small muted" text={inFolder(folders.suite_dir, d.file)} min={28} />
                      </td>
                      <td className={cx(styles["ds-desc"], "small")}>
                        {d.description ? (
                          <ExpandText text={d.description} />
                        ) : (
                          <span className="muted">No description</span>
                        )}
                      </td>
                      <td className="num">{d.cases}</td>
                      <td className="num">{d.pages}</td>
                      <td className="num">{d.fields}</td>
                      <td className="small muted nowrap">{fmtDate(d.modified, "minutes")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
