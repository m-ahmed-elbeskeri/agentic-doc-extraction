/** The plumbing App's whole-visit stores share: the context App provides each through, and the per-tab
 *  values they keep across a reload. */
import type { Context } from "react";
import { createContext, useContext } from "react";

import { readSession, writeSession } from "@/lib/storage";

/** A store's context (`<name>Context`) and its hook (`use<name>`), which throws without a provider. */
export function storeContext<T>(name: string): [Context<T | null>, () => T] {
  const StoreContext = createContext<T | null>(null);
  StoreContext.displayName = `${name}Context`;
  const useStore = (): T => {
    const store = useContext(StoreContext);
    if (!store) throw new Error(`use${name} needs a ${name}Context provider (App sets one)`);
    return store;
  };
  return [StoreContext, useStore];
}

export interface SessionValue<T> {
  /** The kept value, or null: read from sessionStorage once, then from memory. */
  read: () => T | null;
  /** Keeps `value` in memory and in sessionStorage; null (or undefined) removes it. */
  write: (value: T | null) => void;
}

/** A versioned per-tab value (lib/storage readSession/writeSession), dropped if `isShape` refuses it. */
export function sessionValue<T>(key: string, version: number, isShape: (v: unknown) => v is T): SessionValue<T> {
  let loaded = false;
  let value: T | null = null;
  return {
    read: () => {
      if (!loaded) {
        value = readSession(key, version, isShape);
        loaded = true;
      }
      return value;
    },
    write: (next) => {
      value = next;
      loaded = true;
      writeSession(key, version, next);
    },
  };
}
