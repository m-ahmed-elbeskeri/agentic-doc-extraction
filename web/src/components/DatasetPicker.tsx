import { useEffect, useState } from "react";
import { api } from "../api";
import { plural } from "../format";
import type { DatasetInfo } from "../types";

const KEY = "agx.dataset";

const fromHash = (): string | null => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("ds");
const remembered = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

/** Keep the choice in the address (shareable, survives reload) without adding history entries. */
const writeHash = (file: string, isDefault: boolean) => {
  const [path, query = ""] = window.location.hash.split("?");
  const q = new URLSearchParams(query);
  if (isDefault) q.delete("ds");
  else q.set("ds", file);
  const s = q.toString();
  history.replaceState(null, "", `${path || "#/"}${s ? `?${s}` : ""}`);
};

/**
 * The dataset (eval suite file) the Evaluate and Dataset pages work on. Read from `?ds=` in the
 * address, else the last one chosen in this browser, else the server's default.
 */
export function useDataset() {
  const [list, setList] = useState<DatasetInfo[] | null>(null);
  const [file, setFile] = useState<string | null>(() => fromHash() ?? remembered());

  useEffect(() => {
    api.datasets().then((ds) => {
      setList(ds);
      // An unknown or removed file falls back to the default.
      setFile((f) => (f && ds.some((d) => d.file === f) ? f : ds.find((d) => d.default)?.file ?? ds[0]?.file ?? null));
    }).catch(() => setList([]));
  }, []);

  const choose = (next: string) => {
    setFile(next);
    writeHash(next, Boolean(list?.find((d) => d.file === next)?.default));
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* private window: the address still holds the choice */
    }
  };
  return { list, file: list ? file : null, choose };
}

/** The dataset is the first thing an evaluation depends on, so it sits above the case list. */
export function DatasetPicker({ list, file, onChoose }: { list: DatasetInfo[] | null; file: string | null; onChoose: (file: string) => void }) {
  const current = list?.find((d) => d.file === file);
  if (!list) return <div className="skeleton short" />;
  return (
    <label className="stack-field dataset-picker">
      <span className="label">Dataset</span>
      <select value={file ?? ""} onChange={(e) => onChoose(e.target.value)} disabled={list.length < 2}>
        {list.map((d) => (
          <option key={d.file} value={d.file}>
            {d.name} ({plural(d.cases, "case")}){d.default ? ", default" : ""}
          </option>
        ))}
      </select>
      {current?.description && <span className="muted small">{current.description} <span className="mono">evals/{current.file}</span></span>}
    </label>
  );
}

/** "?ds=<file>" for links between pages, empty for the default dataset. */
export const dsQuery = (list: DatasetInfo[] | null, file: string | null): string =>
  file && !list?.find((d) => d.file === file)?.default ? `?ds=${encodeURIComponent(file)}` : "";
