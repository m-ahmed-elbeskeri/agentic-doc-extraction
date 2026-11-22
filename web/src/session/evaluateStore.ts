/** Evaluate's pipeline choice while the page is not shown (and, per tab, across a reload). */
import type { TunableValues } from "@/api/types";
import { isRecord } from "@/lib/storage";
import { STORAGE_KEYS } from "@/lib/storageKeys";

import { sessionValue, storeContext } from "./sessionStore";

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
  const setup = sessionValue(KEY, VERSION, isSetup);
  return { readSetup: setup.read, writeSetup: setup.write };
}

export const [EvaluateStoreContext, useEvaluateStore] = storeContext<EvaluateStore>("EvaluateStore");
