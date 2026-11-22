import type { Folders } from "@/api/types";

/** The server's defaults (server/env.py PATH_VARS), shown without a provider. */
export const DEFAULT_FOLDERS: Folders = { configs_dir: "configs", suite_dir: "evals", reports_dir: "evals/reports" };

/** "configs", "offline.yaml" -> "configs/offline.yaml". The server accepts "/" on every system. */
export const inFolder = (dir: string, file: string): string => `${dir.replace(/[/\\]+$/, "")}/${file}`;
