/** The Playground's state while the page is not shown: its setup (kept across a reload too, but
 *  an uploaded PDF, which the browser cannot keep), the result it last opened, the case saved
 *  from it, and which job its URL means. App holds it, like the jobs, so it lives in session/. */
import { createContext, useContext } from "react";

import type { NewCaseResult, TunableValues } from "../api/types";
import { isRecord, readSession, writeSession } from "../lib/storage";
import { STORAGE_KEYS } from "../lib/storageKeys";
import type { ResultUrl } from "./resultUrl";
import { isResultUrl } from "./resultUrl";

export interface PlaygroundSetup {
  file: File | null;
  sample: string;
  profile: string;
  overrides: TunableValues;
}

const SETUP = STORAGE_KEYS.playground;
const SETUP_VERSION = 1;
type KeptSetup = Omit<PlaygroundSetup, "file"> & { fileName: string | null };
const isKeptSetup = (v: unknown): v is KeptSetup =>
  isRecord(v) &&
  typeof v.sample === "string" &&
  typeof v.profile === "string" &&
  isRecord(v.overrides) &&
  (v.fileName === null || typeof v.fileName === "string");

const URL_STATE = STORAGE_KEYS.resultUrl;
const URL_VERSION = 1;
interface KeptUrl {
  state: ResultUrl;
  gone: string[]; // jobs the server no longer has: a URL naming one does not ask for it again
}
const isKeptUrl = (v: unknown): v is KeptUrl =>
  isRecord(v) && isResultUrl(v.state) && Array.isArray(v.gone) && v.gone.every((j) => typeof j === "string");

export interface PlaygroundStore {
  readSetup: () => (PlaygroundSetup & { lostFile: string | null }) | null;
  writeSetup: (setup: PlaygroundSetup) => void;
  openedRun: () => string | null;
  markOpened: (runId: string) => void;
  /** The case saved from run `runId`, if one was. */
  savedCase: (runId: string) => NewCaseResult | null;
  markSaved: (runId: string, saved: NewCaseResult) => void;
  /** Which job the URL means (session/resultUrl), as the page last worked it out. */
  resultUrl: () => ResultUrl | null;
  setResultUrl: (state: ResultUrl) => void;
  isGone: (job: string) => boolean;
  markGone: (job: string) => void;
}

export function createPlaygroundStore(): PlaygroundStore {
  let setup: PlaygroundSetup | null = null;
  let opened: string | null = null;
  let saved: { runId: string; saved: NewCaseResult } | null = null;
  let url: KeptUrl | null = readSession(URL_STATE, URL_VERSION, isKeptUrl);
  const keepUrl = (next: KeptUrl) => {
    url = next;
    writeSession(URL_STATE, URL_VERSION, next);
  };
  return {
    readSetup: () => {
      if (setup) return { ...setup, lostFile: null };
      const kept = readSession(SETUP, SETUP_VERSION, isKeptSetup);
      if (!kept) return null;
      const { fileName, ...rest } = kept;
      return { ...rest, file: null, lostFile: fileName };
    },
    writeSetup: (next) => {
      setup = next;
      const { file, ...rest } = next;
      writeSession(SETUP, SETUP_VERSION, { ...rest, fileName: file?.name ?? null } satisfies KeptSetup);
    },
    openedRun: () => opened,
    markOpened: (runId) => {
      opened = runId;
    },
    savedCase: (runId) => (saved?.runId === runId ? saved.saved : null),
    markSaved: (runId, next) => {
      saved = { runId, saved: next };
    },
    resultUrl: () => url?.state ?? null,
    setResultUrl: (state) => keepUrl({ state, gone: url?.gone ?? [] }),
    isGone: (job) => url?.gone.includes(job) ?? false,
    markGone: (job) => {
      // The last few are enough: a job id is not reused.
      const gone = [...(url?.gone ?? []).filter((j) => j !== job), job].slice(-20);
      keepUrl({ state: url?.state ?? { kind: "idle", seen: null }, gone });
    },
  };
}

export const PlaygroundStoreContext = createContext<PlaygroundStore | null>(null);

export function usePlaygroundStore(): PlaygroundStore {
  const store = useContext(PlaygroundStoreContext);
  if (!store) throw new Error("usePlaygroundStore needs a PlaygroundStoreContext provider (App sets one)");
  return store;
}
