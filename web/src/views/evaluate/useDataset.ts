import { useState } from "react";

import { queries } from "@/api/queries";
import type { DatasetInfo } from "@/api/types";
import { listOf, useApi } from "@/api/useApi";
import { defaultDataset } from "@/domain/metaLookups";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { DATASET_FILE } from "@/lib/routes";
import { readStored, writeStored } from "@/lib/storage";
import { STORAGE_KEYS } from "@/lib/storageKeys";

const KEY = STORAGE_KEYS.dataset;

const remembered = (): string | null => readStored(KEY);

export interface DatasetChoice {
  list: DatasetInfo[] | null; // null while loading; empty if the list could not be loaded
  file: string | null; // the dataset chosen, null until the list is in (or if there is none)
  error: string | null; // why the list could not be loaded
  choose: (file: string) => void;
}

/** Evaluate's dataset: `?dataset_file=` (so Back, Forward and pasted links change it), else the last
 *  one chosen in this browser, else the server's default. */
export function useDataset(): DatasetChoice {
  const loaded = useApi(queries.datasets());
  const list = listOf(loaded);
  const error = loaded.error;
  // The choice lives in the URL, pushed so Back returns to the previous dataset (as the runs
  // filter does); with none there, the one this browser remembered when the page opened.
  const [fallback] = useState<string | null>(remembered);
  const wanted = useHashParams().get(DATASET_FILE) ?? fallback;
  const file = list && wanted && list.some((d) => d.file === wanted) ? wanted : defaultDataset(list);

  const choose = (next: string) => {
    writeParams({ [DATASET_FILE]: next }, true);
    writeStored(KEY, next);
  };
  return { list, file, error, choose };
}
