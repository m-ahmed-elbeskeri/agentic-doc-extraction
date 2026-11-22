import type { DatasetInfo, Folders, Meta, ProfileInfo } from "@/api/types";

/** The server's default dataset file, else the first listed; null for none. */
export const defaultDataset = (list?: DatasetInfo[] | null): string | null =>
  list?.find((d) => d.default)?.file ?? list?.[0]?.file ?? null;

export const profileOf = (meta: Meta, file?: string | null): ProfileInfo | undefined =>
  file ? meta.profiles.find((p) => p.file === file) : undefined;

/** The server's defaults (server/env.py PATH_VARS), shown without a provider. */
export const DEFAULT_FOLDERS: Folders = { configs_dir: "configs", suite_dir: "evals", reports_dir: "evals/reports" };

/** "configs", "offline.yaml" -> "configs/offline.yaml". The server accepts "/" on every system. */
export const inFolder = (dir: string, file: string): string => `${dir.replace(/[/\\]+$/, "")}/${file}`;
