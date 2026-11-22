/** Playground state while the page is hidden: its setup (kept across reloads too, minus an uploaded PDF),
 *  the last opened result, its save-as-case form, and the job last put in the URL. */
import { createContext, useContext } from "react";

import type { NewCaseResult, TunableValues } from "@/api/types";
import { hashParams } from "@/lib/address";
import { isRecord, readSession, writeSession } from "@/lib/storage";
import { STORAGE_KEYS } from "@/lib/storageKeys";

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

const WRITTEN = STORAGE_KEYS.resultJob;
const WRITTEN_VERSION = 1;
const isJob = (v: unknown): v is string => typeof v === "string";

export interface CaseForm {
  open: boolean;
  picked: string | null; // the dataset chosen, if not the default
  caseId: string;
  description: string;
  saved: NewCaseResult | null;
}

export interface PlaygroundStore {
  readSetup: () => (PlaygroundSetup & { lostFile: string | null }) | null;
  writeSetup: (setup: PlaygroundSetup) => void;
  openedRun: () => string | null;
  markOpened: (runId: string) => void;
  caseForm: (runId: string) => CaseForm | null;
  keepCaseForm: (runId: string, form: CaseForm) => void;
  /** Record a save into the kept form, so it survives the page unmounting mid-request. */
  markCaseSaved: (runId: string, saved: NewCaseResult) => void;
  /** With nothing kept (a new tab), the URL's own. */
  writtenJob: () => string | null;
  markWritten: (job: string) => void;
}

export function createPlaygroundStore(): PlaygroundStore {
  let setup: PlaygroundSetup | null = null;
  let opened: string | null = null;
  let form: { runId: string; form: CaseForm } | null = null;
  let written = readSession(WRITTEN, WRITTEN_VERSION, isJob) ?? hashParams().get("job");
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
    caseForm: (runId) => (form?.runId === runId ? form.form : null),
    keepCaseForm: (runId, next) => {
      form = { runId, form: next };
    },
    markCaseSaved: (runId, saved) => {
      const kept = form?.runId === runId ? form.form : { picked: null, caseId: "", description: "" };
      form = { runId, form: { ...kept, open: false, saved } };
    },
    writtenJob: () => written,
    markWritten: (job) => {
      written = job;
      writeSession(WRITTEN, WRITTEN_VERSION, job);
    },
  };
}

export const PlaygroundStoreContext = createContext<PlaygroundStore | null>(null);

export function usePlaygroundStore(): PlaygroundStore {
  const store = useContext(PlaygroundStoreContext);
  if (!store) throw new Error("usePlaygroundStore needs a PlaygroundStoreContext provider (App sets one)");
  return store;
}
