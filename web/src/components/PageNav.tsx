import { createContext, useEffect, useState } from "react";

/** Wide enough to dock the app's left sidebar; below it the sidebar opens as a drawer. */
export const SIDEBAR_QUERY = "(min-width: 768px)";

/**
 * The part of the app sidebar a page may fill with its own outline (the run page puts its cases,
 * view tabs and form sections there). Null while the sidebar is not shown.
 */
export const PageNavSlot = createContext<HTMLElement | null>(null);

/** True while the media query matches. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const set = () => setOn(m.matches);
    set();
    m.addEventListener("change", set);
    return () => m.removeEventListener("change", set);
  }, [query]);
  return on;
}
