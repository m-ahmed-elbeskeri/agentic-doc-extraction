import { useState } from "react";

import { queries } from "../../api/queries";
import type { DatasetInfo } from "../../api/types";
import { listOf, useApi } from "../../api/useApi";
import { useHashParams } from "../../hooks/useAddress";
import { writeParams } from "../../lib/address";
import { defaultDataset } from "../../lib/lookups";
import { DATASET_FILE } from "../../lib/routes";
import { readStored, writeStored } from "../../lib/storage";
import { STORAGE_KEYS } from "../../lib/storageKeys";

const KEY = STORAGE_KEYS.dataset;

const remembered = (): string | null => readStored(KEY);

export interface DatasetChoice {
  list: DatasetInfo[] | null; // null while loading; empty if the list could not be loaded
  file: string | null; // the dataset chosen, null until the list is in (or if there is none)
  error: string | null; // why the list could not be loaded
  choose: (file: string) => void;
}

/**
 * The dataset the Evaluate page runs on: `?dataset_file=` in the URL (so Back, Forward and a pasted
 * link change it while the page is shown), else the last one chosen in this browser, else the
 * server's default.
 */
export function useDataset(): DatasetChoice {
  const loaded = useApi(queries.datasets());
  const list = listOf(loaded);
  const error = loaded.error;
  const [chosen, setChosen] = useState<string | null>(remembered);
  const wanted = useHashParams().get(DATASET_FILE) ?? chosen;
  // An unknown or removed file falls back to the default.
  const file = list && wanted && list.some((d) => d.file === wanted) ? wanted : defaultDataset(list);

  const choose = (next: string) => {
    setChosen(next);
    // The default needs no key; if storage is blocked, the URL still holds the choice.
    writeParams({ [DATASET_FILE]: list?.find((d) => d.file === next)?.default ? null : next });
    writeStored(KEY, next);
  };
  return { list, file, error, choose };
}
