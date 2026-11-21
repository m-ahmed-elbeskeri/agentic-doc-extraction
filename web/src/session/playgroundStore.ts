/** The Playground's state while the page is not shown: its setup (kept across a reload too, but
 *  an uploaded PDF, which the browser cannot keep) and the result it last opened. App holds it,
 *  like the jobs, so it lives in session/. */
import { createContext, useContext } from "react";

import type { TunableValues } from "../api/types";
import { readSession, writeSession } from "../lib/storage";
import { STORAGE_KEYS } from "../lib/storageKeys";

export interface PlaygroundSetup {
  file: File | null;
  sample: string;
  profile: string;
  overrides: TunableValues;
}

const SETUP = STORAGE_KEYS.playground;
type KeptSetup = Omit<PlaygroundSetup, "file"> & { fileName: string | null };

export interface PlaygroundStore {
  readSetup: () => (PlaygroundSetup & { lostFile: string | null }) | null;
  writeSetup: (setup: PlaygroundSetup) => void;
  openedRun: () => string | null;
  markOpened: (runId: string) => void;
}

export function createPlaygroundStore(): PlaygroundStore {
  let setup: PlaygroundSetup | null = null;
  let opened: string | null = null;
  return {
    readSetup: () => {
      if (setup) return { ...setup, lostFile: null };
      const kept = readSession<KeptSetup>(SETUP);
      if (!kept) return null;
      const { fileName, ...rest } = kept;
      return { ...rest, file: null, lostFile: fileName };
    },
    writeSetup: (next) => {
      setup = next;
      const { file, ...rest } = next;
      writeSession(SETUP, { ...rest, fileName: file?.name ?? null } satisfies KeptSetup);
    },
    openedRun: () => opened,
    markOpened: (runId) => {
      opened = runId;
    },
  };
}

export const PlaygroundStoreContext = createContext<PlaygroundStore | null>(null);

export function usePlaygroundStore(): PlaygroundStore {
  const store = useContext(PlaygroundStoreContext);
  if (!store) throw new Error("usePlaygroundStore needs a PlaygroundStoreContext provider (App sets one)");
  return store;
}
