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

/** What the user has typed into the save-as-case form. */
export interface CaseForm {
  open: boolean;
  picked: string | null; // the dataset chosen, if not the default
  caseId: string;
  description: string;
}

/** Where the save stands. Kept apart from the form and watched, because the request outlives the
 *  component when the page is left mid-save: the one shown on return must see it end. */
export interface CaseSave {
  pending: boolean;
  saved: NewCaseResult | null;
  /** Why the last save was refused (an ApiError), until the next try. */
  failure: unknown;
}

const NOT_SAVED: CaseSave = { pending: false, saved: null, failure: null };

/** How many results' save-as-case forms are kept for the visit. */
const KEPT_CASE_FORMS = 10;

export interface PlaygroundStore {
  readSetup: () => (PlaygroundSetup & { lostFile: string | null }) | null;
  writeSetup: (setup: PlaygroundSetup) => void;
  openedRun: () => string | null;
  markOpened: (runId: string) => void;
  caseForm: (runId: string) => CaseForm | null;
  keepCaseForm: (runId: string, form: CaseForm) => void;
  /** The save of `runId`'s result as a case; the same object until it changes. */
  caseSave: (runId: string) => CaseSave;
  setCaseSave: (runId: string, save: CaseSave) => void;
  subscribeCaseSave: (listener: () => void) => () => void;
  /** The task's last result (its job) the page has dealt with: put in the URL, or left out because
   *  a link opened meanwhile named another job. A newer result is still to be dealt with. */
  lastHandledResult: () => string | null;
  markResultHandled: (job: string) => void;
}

export function createPlaygroundStore(): PlaygroundStore {
  let setup: PlaygroundSetup | null = null;
  const keptSetup = sessionValue(SETUP, SETUP_VERSION, isKeptSetup);
  let opened: string | null = null;
  // Each result's save-as-case form and its save, by run: a save of one result that ends while another's
  // form is being filled in touches only its own. The oldest are dropped past a few (results come and go).
  const caseForms = new Map<string, { form: CaseForm | null; save: CaseSave }>();
  const caseEntry = (runId: string) => caseForms.get(runId) ?? { form: null, save: NOT_SAVED };
  const keepEntry = (runId: string, entry: { form: CaseForm | null; save: CaseSave }) => {
    caseForms.delete(runId);
    caseForms.set(runId, entry);
    for (const old of caseForms.keys()) if (caseForms.size > KEPT_CASE_FORMS) caseForms.delete(old);
  };
  const saveListeners = new Set<() => void>();
  let lastHandled: string | null = null;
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
    caseForm: (runId) => caseEntry(runId).form,
    keepCaseForm: (runId, next) => keepEntry(runId, { form: next, save: caseEntry(runId).save }),
    caseSave: (runId) => caseEntry(runId).save,
    setCaseSave: (runId, save) => {
      const kept = caseEntry(runId).form;
      // A save that ends closes its form, wherever it was left.
      keepEntry(runId, { form: kept && save.saved ? { ...kept, open: false } : kept, save });
      for (const listener of saveListeners) listener();
    },
    subscribeCaseSave: (listener) => {
      saveListeners.add(listener);
      return () => saveListeners.delete(listener);
    },
    lastHandledResult: () => lastHandled,
    markResultHandled: (job) => {
      lastHandled = job;
    },
  };
}

export const [PlaygroundStoreContext, usePlaygroundStore] = storeContext<PlaygroundStore>("PlaygroundStore");
