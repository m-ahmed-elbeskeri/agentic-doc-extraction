/** App provides the server's folders once meta loads, so paths follow a folder moved in Settings. */
import { createContext, useContext } from "react";

import type { Folders } from "@/api/types";
import { DEFAULT_FOLDERS } from "@/domain/metaLookups";

const FoldersContext = createContext<Folders>(DEFAULT_FOLDERS);

export const FoldersProvider = FoldersContext.Provider;

export const useFolders = (): Folders => useContext(FoldersContext);
