import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

// Controls that use the arrow keys themselves: region shortcuts leave their keys alone.
const OWN_ARROWS = "select, input, textarea, [role=tab], [role=radio]";

/** A callback ref: attached when the element mounts (maybe after the component), detached once. */
type KeysRef = (el: HTMLElement | null) => (() => void) | undefined;

/** `onKey` sees keys pressed with focus inside the element, except in fields, tabs and radios, and keys
 *  already handled (preventDefault), so nested regions with the same shortcut act once. */
export function useKeysWithin(onKey: (e: globalThis.KeyboardEvent) => void): KeysRef {
  const latest = useRef(onKey);
  useLayoutEffect(() => {
    latest.current = onKey;
  });
  return useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const listener = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as HTMLElement).closest(OWN_ARROWS)) return;
      latest.current(e);
    };
    el.addEventListener("keydown", listener);
    return () => el.removeEventListener("keydown", listener);
  }, []);
}

/** Used keys are marked handled, so an enclosing region that also turns pages does not turn it twice. */
export function usePageKeys(page: number, count: number, onPage: (page: number) => void): KeysRef {
  return useKeysWithin((e) => {
    if (count < 1) return; // nothing shown yet
    if (e.key === "ArrowRight" && page < count) onPage(page + 1);
    else if (e.key === "ArrowLeft" && page > 1) onPage(page - 1);
    else return;
    e.preventDefault();
  });
}

/** Whole-page single-key shortcuts. Ignores modified keys, keys typed into a field, and every key while a
 *  dialog is open (the page behind it is inert). */
export function useGlobalKeys(onKey: (e: globalThis.KeyboardEvent) => void): void {
  const handler = useEffectEvent(onKey);
  useEffect(() => {
    const listener = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, select, textarea, [contenteditable]")) return;
      if (document.querySelector("dialog[open]")) return;
      handler(e);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
