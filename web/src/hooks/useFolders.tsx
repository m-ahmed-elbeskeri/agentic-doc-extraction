/** The server's folders for every page: App provides them once meta has loaded, so a path the
 *  app shows or writes follows a folder moved on the Settings page. */
import { createContext, useContext } from "react";

import type { Folders } from "../api/types";
import { DEFAULT_FOLDERS } from "../lib/folders";

const FoldersContext = createContext<Folders>(DEFAULT_FOLDERS);

export const FoldersProvider = FoldersContext.Provider;

export const useFolders = (): Folders => useContext(FoldersContext);
