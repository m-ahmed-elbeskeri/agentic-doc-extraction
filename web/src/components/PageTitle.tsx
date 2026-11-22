/** A page's h1: takes focus when its page opens, as a page load would, and if it unmounts while
 *  focused hands focus to the next title, never to the body. Also names the browser tab. */
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { cx } from "@/lib/format";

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

export function PageTitle({ children, className }: { children: ReactNode; className?: string }) {
  const focus = useContext(TitleFocus);
  const self = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const el = self.current;
    if (!focus || !el) return;
    if (focus.claim()) el.focus({ preventScroll: true });
    return () => {
      // Unmounted while focused (the loading title): the next title takes focus.
      if (document.activeElement === el) focus.pass();
    };
  }, [focus]);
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
