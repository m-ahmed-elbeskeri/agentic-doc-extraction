/** A page's h1, which takes keyboard and screen-reader focus when its page has just opened, as a
 *  page load would put it: the first title rendered for a new page takes it. A title that goes while
 *  it has focus (a loading page's, replaced by the loaded page's) hands it to the next one, so it
 *  never falls back to the document body. It also names the browser tab after the page. */
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { cx } from "../lib/format";

/** The app's name, after the page's in the browser tab (index.html has it alone). */
export const APP_NAME = "Agentic Extractor";

/** App's side: `claim` says whether this title is the first rendered for a newly opened page (and
 *  takes the focus for it); `pass` hands it to the next title. */
export const TitleFocus = createContext<{ claim: () => boolean; pass: () => void } | null>(null);

/** App's side of TitleFocus, for the page shown (`page`: its view and argument, not its params):
 *  the first title rendered for a new page takes focus; the page first loaded keeps focus where
 *  the browser put it. */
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

export function PageTitle({ children, className }: { children: ReactNode; className?: string }) {
  const focus = useContext(TitleFocus);
  const self = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const el = self.current;
    if (!focus || !el) return;
    if (focus.claim()) el.focus({ preventScroll: true });
    return () => {
      // Gone while focused (the loading title, as the page arrives): the next title takes it.
      if (document.activeElement === el) focus.pass();
    };
  }, [focus]);
  // The tab says which page (and which run or dataset) it shows, for tabs, history and bookmarks.
  useEffect(() => {
    const text = self.current?.textContent?.trim();
    document.title = text ? `${text} · ${APP_NAME}` : APP_NAME;
  });
  return (
    <h1 ref={self} className={cx("page-title", className)} tabIndex={-1}>
      {children}
    </h1>
  );
}

/** Focus the page's title, else the page itself (the skip link). */
export function focusPageTitle(main: HTMLElement | null): void {
  const title = main?.querySelector<HTMLElement>("h1");
  (title ?? main)?.focus({ preventScroll: true });
}
