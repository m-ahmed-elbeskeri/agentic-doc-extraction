/** Keyboard shortcuts as hooks: for a region, for turning pages, and for the whole page. */
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

// Controls that use the arrow keys themselves: region shortcuts leave their keys alone.
const OWN_ARROWS = "select, input, textarea, [role=tab], [role=radio]";

/** A callback ref, for the element its listener goes on: it is attached when the element is
 *  drawn (perhaps later than the component, like the Playground's result panels) and taken off
 *  when it goes, once each. */
type KeysRef = (el: HTMLElement | null) => (() => void) | undefined;

/** Keyboard shortcuts for a region (e.g. left and right arrows to turn pages): `onKey` sees every
 *  key pressed while focus is inside the element given the returned ref, except in fields, tabs
 *  and radio groups, and keys something inside already handled (preventDefault): a region inside
 *  another with the same shortcut, such as the page viewer in the Playground, turns the page once. */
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

/** Left and right arrows turn the pages of a `count`-page document inside the element given the
 *  returned ref (through useKeysWithin, so fields, tabs and radios keep their own arrows). A key
 *  used is marked handled (preventDefault): a page viewer inside a region that also turns pages
 *  turns it once. */
export function usePageKeys(page: number, count: number, onPage: (page: number) => void): KeysRef {
  return useKeysWithin((e) => {
    if (count < 1) return; // nothing shown yet
    if (e.key === "ArrowRight" && page < count) onPage(page + 1);
    else if (e.key === "ArrowLeft" && page > 1) onPage(page - 1);
    else return;
    e.preventDefault();
  });
}

/** Single-key shortcuts for the whole page while the calling view is shown (e.g. J and K to step
 *  through mistakes). Keys with Ctrl, Alt or Meta, keys typed into a field, and every key while a
 *  dialog is open (the page behind it is inert) are left alone. */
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
