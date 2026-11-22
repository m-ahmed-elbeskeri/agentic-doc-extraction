/** Evaluate's pipeline choice while the page is not shown (and, per tab, across a reload). */
import { createContext, useContext } from "react";

import type { TunableValues } from "@/api/types";
import { isRecord, readSession, writeSession } from "@/lib/storage";
import { STORAGE_KEYS } from "@/lib/storageKeys";

export interface EvaluateSetup {
  profile: string;
  overrides: TunableValues;
  label: string;
}

const KEY = STORAGE_KEYS.evaluate;
const VERSION = 1;
const isSetup = (v: unknown): v is EvaluateSetup =>
  isRecord(v) && typeof v.profile === "string" && isRecord(v.overrides) && typeof v.label === "string";

export interface EvaluateStore {
  readSetup: () => EvaluateSetup | null;
  writeSetup: (setup: EvaluateSetup) => void;
}

export function createEvaluateStore(): EvaluateStore {
  let setup: EvaluateSetup | null = null;
  return {
    readSetup: () => setup ?? readSession(KEY, VERSION, isSetup),
    writeSetup: (next) => {
      setup = next;
      writeSession(KEY, VERSION, next);
    },
  };
}

export const EvaluateStoreContext = createContext<EvaluateStore | null>(null);

export function useEvaluateStore(): EvaluateStore {
  const store = useContext(EvaluateStoreContext);
  if (!store) throw new Error("useEvaluateStore needs an EvaluateStoreContext provider (App sets one)");
  return store;
}
