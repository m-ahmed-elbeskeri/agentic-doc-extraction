/** Title focus across page changes (App provides TitleFocus; PageTitle claims it), and the tab title's suffix. */
import { createContext, useMemo, useRef } from "react";

export const APP_NAME = "Agentic Extractor";

/** `claim`: is this the first title of a newly opened page (it takes focus); `pass`: hand it on. */
export const TitleFocus = createContext<{ claim: () => boolean; pass: () => void } | null>(null);

/** App's side of TitleFocus; `page` is the view and argument. The first page keeps the browser's focus. */
export function useTitleFocus(page: string) {
  const focusedFor = useRef<string | null>(page);
  return useMemo(
    () => ({
      claim: () => {
        if (focusedFor.current === page) return false;
        focusedFor.current = page;
        return true;
      },
      pass: () => {
        focusedFor.current = null;
      },
    }),
    [page],
  );
}

/** Focus the page's title, else the page itself (the skip link). */
export function focusPageTitle(main: HTMLElement | null): void {
  const title = main?.querySelector<HTMLElement>("h1");
  (title ?? main)?.focus({ preventScroll: true });
}
