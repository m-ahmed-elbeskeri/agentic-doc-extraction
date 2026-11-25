/** Datasets and their labelled cases (/api/datasets, /api/dataset). */
import type { CaseThresholds } from "./runs";

export interface DatasetCase {
  id: string;
  description: string;
  tags: string[];
  input: string;
  golden: string;
  pages: number;
  fields: number;
  sections: string[];
  /** By gate name (a strategy, or a profile's `gate`). */
  thresholds: Record<string, Omit<CaseThresholds, "max_silent_errors"> & { max_silent_errors?: number | null }>;
}

export interface DatasetInfo {
  file: string;
  name: string;
  description: string;
  cases: number;
  pages: number;
  fields: number;
  critical_fields: number;
  default: boolean;
  modified: string;
}

export interface PoolCase {
  id: string;
  description: string;
  input: string;
  tags: string[];
  pages: number;
  fields: number;
  datasets: string[];
}

export interface DatasetEdit {
  file?: string; // create only: the file to write, else the server makes one from the name
  name: string;
  description: string;
  critical_fields?: string[]; // left out on create: the default dataset's
  cases: string[];
}

export interface Dataset {
  file: string;
  name: string;
  description: string;
  critical_fields: string[];
  cases: DatasetCase[];
}

export interface DatasetDetail {
  id: string;
  description: string;
  input: string;
  document: Record<string, unknown>;
  annotations: Record<string, { page?: number | string; value?: unknown; evidence?: string }>;
}

export interface DatasetDeleted {
  deleted: string;
}

/** DatasetBody in server/schemas.py; `document` becomes the case's golden label. */
export interface NewCase {
  document: Record<string, unknown>;
  dataset_file?: string | null; // the dataset file to add it to; none: the default
  case_id: string;
  description: string;
  run_id: string;
}

/** `golden` is relative to the dataset's folder; `input` is the PDF's name in the data folder. */
export interface NewCaseResult {
  case_id: string;
  golden: string;
  input: string;
  dataset_file: string;
}

/** PUT /api/dataset/{case}: the golden file written, by name. */
export interface CaseSaved {
  saved: string;
}
