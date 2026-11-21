import type { DatasetInfo } from "../../api/types";
import { useFolders } from "../../hooks/useFolders";
import { inFolder } from "../../lib/folders";
import { cx, plural } from "../../lib/format";
import styles from "./DatasetPicker.module.css";

/** The dataset is the first thing an evaluation depends on, so it sits above the case list. */
export function DatasetPicker({
  list,
  file,
  onChoose,
}: {
  list: DatasetInfo[] | null;
  file: string | null;
  onChoose: (file: string) => void;
}) {
  const folders = useFolders();
  const current = list?.find((d) => d.file === file);
  if (!list) return <div className="skeleton short" />;
  return (
    <label className={cx(styles["dataset-picker"], "stack-field")}>
      <span className="label">Dataset</span>
      <select value={file ?? ""} onChange={(e) => onChoose(e.target.value)} disabled={list.length < 2}>
        {list.map((d) => (
          <option key={d.file} value={d.file}>
            {d.name} ({plural(d.cases, "case")}){d.default ? ", default" : ""}
          </option>
        ))}
      </select>
      {current?.description && (
        <span className="muted small">
          {current.description} <span className="mono">{inFolder(folders.suite_dir, current.file)}</span>
        </span>
      )}
    </label>
  );
}
