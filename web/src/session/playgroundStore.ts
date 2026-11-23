/** Playground state while the page is hidden: its setup (kept across reloads too, minus an uploaded PDF),
 *  the last opened result, its save-as-case form, and the last extraction result the page has put in
 *  the URL or let a link override. */
import type { NewCaseResult, TunableValues } from "@/api/types";
import { isRecord } from "@/lib/storage";
import { STORAGE_KEYS } from "@/lib/storageKeys";

import { sessionValue, storeContext } from "./sessionStore";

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
  /** The task's last result (its job) the page has dealt with: put in the URL, or left out because
   *  a link opened meanwhile named another job. A newer result is still to be dealt with. */
  seenResult: () => string | null;
  markSeen: (job: string) => void;
}

export function createPlaygroundStore(): PlaygroundStore {
  let setup: PlaygroundSetup | null = null;
  const keptSetup = sessionValue(SETUP, SETUP_VERSION, isKeptSetup);
  let opened: string | null = null;
  let form: { runId: string; form: CaseForm } | null = null;
  let seen: string | null = null;
  return {
    readSetup: () => {
      if (setup) return { ...setup, lostFile: null };
      const kept = keptSetup.read();
      if (!kept) return null;
      const { fileName, ...rest } = kept;
      return { ...rest, file: null, lostFile: fileName };
    },
    writeSetup: (next) => {
      setup = next;
      const { file, ...rest } = next;
      keptSetup.write({ ...rest, fileName: file?.name ?? null });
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
    seenResult: () => seen,
    markSeen: (job) => {
      seen = job;
    },
  };
}

export const [PlaygroundStoreContext, usePlaygroundStore] = storeContext<PlaygroundStore>("PlaygroundStore");
